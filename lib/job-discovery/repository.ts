import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { DiscoveryJobSchema, EmployerAttestationSchema, JobStatusSchema, NormalizedJobSchema, PastedJobInputSchema, PastedJobSchema, JobVerificationEventSchema, VerificationObservationSchema, PullSchema, UrlImportedJobSchema } from "./model";
import type { ConfiguredJobSource, DiscoveryJob, EmployerAttestation, JobStatus, NormalizedJob, PastedJob, PastedJobInput, JobVerificationEvent, UrlImportedJob, VerificationObservation } from "./model";
import { UrlImportError } from "./url-import";

const rejectedSourceRecordSchema = z.object({
  sourceJobId: z.string().min(1),
  reason: z.string().min(1),
});
export type RejectedSourceRecord = z.infer<typeof rejectedSourceRecordSchema>;

const sourceStateSchema = z.object({
  sourceId: z.string(),
  providerId: z.string(),
  boardId: z.string(),
  employerId: z.string().optional(),
  requisitionNamespace: z.string().optional(),
  lastSuccessfulAt: z.string().datetime({ offset: true }).optional(),
  lastAttemptAt: z.string().datetime({ offset: true }),
  error: z.string().optional(),
  rejectedRecords: z.array(rejectedSourceRecordSchema).optional(),
});
const storeSchema = z.object({
  schemaVersion: z.literal(1),
  jobs: z.array(DiscoveryJobSchema),
  sources: z.array(sourceStateSchema),
});
export type SourceState = z.infer<typeof sourceStateSchema>;

export interface JobRepository {
  upsert(job: NormalizedJob): Promise<void>;
  get(id: string): Promise<DiscoveryJob | null>;
  list(): Promise<DiscoveryJob[]>;
  setStatus(id: string, status: JobStatus): Promise<void>;
  setPull(id: string, pull: number | null, reason: string | null): Promise<void>;
  appendVerificationEvent(jobId: string, observation: VerificationObservation, checkedUrl: string, userNotes?: string, employerAttestation?: EmployerAttestation, correctsEventId?: string): Promise<DiscoveryJob>;
  retractVerificationEvent(jobId: string, eventId: string, reason: string): Promise<DiscoveryJob>;
}

export class JsonJobRepository implements JobRepository {
  private queue: Promise<void> = Promise.resolve();

  constructor(private readonly filePath: string) {}

  async list(): Promise<DiscoveryJob[]> {
    await this.queue;
    return (await this.read()).jobs;
  }

  async get(id: string): Promise<DiscoveryJob | null> {
    return (await this.list()).find((job) => job.id === id) ?? null;
  }

  async sourceStates(): Promise<SourceState[]> {
    await this.queue;
    return (await this.read()).sources;
  }

  async upsert(job: NormalizedJob): Promise<void> {
    const valid = NormalizedJobSchema.parse(job);
    await this.update((store) => {
      const index = store.jobs.findIndex((item) => item.id === valid.id);
      if (index < 0) store.jobs.push(valid);
      else {
        if (store.jobs[index]!.sourceKind === "pasted" || store.jobs[index]!.sourceKind === "url") {
          throw new Error("Job ID already belongs to a pasted or imported job.");
        }
        store.jobs[index] = valid;
      }
    });
  }

  async createUrlImported(job: UrlImportedJob): Promise<UrlImportedJob> {
    const valid = UrlImportedJobSchema.parse(job);
    await this.update((store) => {
      if (store.jobs.some((existing) => existing.id === valid.id)) throw new Error("Job ID already exists.");
      const repeat = store.jobs.find((existing) => existing.sourceKind === "url" &&
        existing.urlImport.boardToken.toLowerCase() === valid.urlImport.boardToken.toLowerCase() &&
        existing.urlImport.postingId === valid.urlImport.postingId);
      if (repeat) throw new UrlImportError("DUPLICATE_IMPORT", "This posting was already imported.", repeat.id);
      store.jobs.push(valid);
    });
    return valid;
  }

  async createPasted(input: PastedJobInput): Promise<PastedJob> {
    const data = PastedJobInputSchema.parse(input);
    const now = new Date().toISOString();
    const job = PastedJobSchema.parse({
      sourceKind: "pasted",
      id: `pasted:${randomUUID()}`,
      title: data.title,
      ...(data.companyName ? { companyName: data.companyName } : {}),
      ...(data.location ? { location: data.location } : {}),
      ...(data.employment_type ? { employment_type: data.employment_type } : {}),
      description: data.description,
      ...(data.userProvidedUrl ? { userProvidedUrl: { url: data.userProvidedUrl, verification: "UNVERIFIED" } } : {}),
      discoveredAt: now,
      lastSeenAt: now,
      status: "new",
    });
    await this.update((store) => {
      if (store.jobs.some((existing) => existing.id === job.id)) throw new Error("Job ID already exists.");
      store.jobs.push(job);
    });
    return job;
  }

  async setStatus(id: string, status: JobStatus): Promise<void> {
    JobStatusSchema.parse(status);
    await this.update((store) => {
      const job = store.jobs.find((item) => item.id === id);
      if (!job) throw new Error(`Job "${id}" not found.`);
      job.status = status;
      delete job.statusBeforeClosure;
    });
  }

  async setPull(id: string, pull: number | null, reason: string | null): Promise<void> {
    const validPull = PullSchema.nullable().parse(pull);
    const validReason = z.string().trim().max(2000).nullable().parse(reason);
    await this.update((store) => {
      const job = store.jobs.find((item) => item.id === id);
      if (!job) throw new Error(`Job "${id}" not found.`);
      job.pull = validPull ?? undefined;
      job.pull_reason = validReason || undefined;
    });
  }

  async appendVerificationEvent(
    jobId: string,
    observation: VerificationObservation,
    checkedUrl: string,
    userNotes?: string,
    employerAttestation?: EmployerAttestation,
    correctsEventId?: string,
  ): Promise<DiscoveryJob> {
    VerificationObservationSchema.parse(observation);
    if (employerAttestation) EmployerAttestationSchema.parse(employerAttestation);
    const urlValidated = z.string().url().refine(
      (value) => {
        const protocol = new URL(value).protocol;
        return protocol === "http:" || protocol === "https:";
      },
      "URL must use HTTP or HTTPS.",
    ).parse(checkedUrl);

    let resultJob: DiscoveryJob | undefined;
    await this.update((store) => {
      const job = store.jobs.find((item) => item.id === jobId);
      if (!job) throw new Error(`Job "${jobId}" not found.`);
      if (employerAttestation && job.employerId && job.employerId !== employerAttestation.employerId) {
        throw new Error("Attested employer does not match the sighting's employer.");
      }
      if (correctsEventId) assertActiveObservation(job, correctsEventId);

      const event: JobVerificationEvent = {
        id: randomUUID(),
        jobId,
        recordedAt: new Date().toISOString(),
        observation,
        checkedUrl: urlValidated,
        userNotes: userNotes?.trim() || undefined,
        kind: correctsEventId ? "correction" : "observation",
        referencesEventId: correctsEventId,
        employerAttestation,
      };

      JobVerificationEventSchema.parse(event);

      if (!job.verificationHistory) {
        job.verificationHistory = [];
      }
      job.verificationHistory.push(event);
      resultJob = job;
    });

    return resultJob!;
  }

  async retractVerificationEvent(jobId: string, eventId: string, reason: string): Promise<DiscoveryJob> {
    const validReason = z.string().trim().min(1).max(2000).parse(reason);
    let resultJob: DiscoveryJob | undefined;
    await this.update((store) => {
      const job = store.jobs.find((item) => item.id === jobId);
      if (!job) throw new Error(`Job "${jobId}" not found.`);
      const original = assertActiveObservation(job, eventId);
      const event = JobVerificationEventSchema.parse({
        id: randomUUID(), jobId, recordedAt: new Date().toISOString(),
        kind: "retraction", referencesEventId: eventId,
        observation: original.observation, checkedUrl: original.checkedUrl, userNotes: validReason,
      });
      job.verificationHistory!.push(event);
      resultJob = job;
    });
    return resultJob!;
  }

  async successfulRefresh(
    source: ConfiguredJobSource,
    incoming: NormalizedJob[],
    timestamp: string,
    rejectedRecords: RejectedSourceRecord[] = [],
  ): Promise<void> {
    const jobs = z.array(NormalizedJobSchema).parse(incoming);
    const rejected = z.array(rejectedSourceRecordSchema).parse(rejectedRecords);
    // A rejected record was present on the board, so its stored job must not be treated as missing.
    const rejectedIds = new Set(rejected.map((record) => record.sourceJobId));
    const ids = new Set<string>();
    for (const job of jobs) {
      if (job.sourceId !== source.id || job.providerId !== source.providerId ||
          job.employerId !== source.employerId ||
          (job.requisitionEvidence && job.requisitionEvidence.namespace !== source.requisitionNamespace) ||
          ids.has(job.id)) {
        throw new Error("Source refresh contains invalid or duplicate job identities.");
      }
      ids.add(job.id);
    }
    await this.update((store) => {
      assertSameBoard(store.sources, source);
      for (const job of jobs) {
        const index = store.jobs.findIndex((item) => item.id === job.id);
        const existing = store.jobs[index];
        if (existing && (existing.sourceKind === "pasted" || existing.sourceKind === "url" || existing.sourceId !== source.id ||
            existing.providerId !== source.providerId || existing.sourceJobId !== job.sourceJobId)) {
          throw new Error("Source refresh conflicts with an existing job identity.");
        }
        const providerJob = { ...job };
        delete providerJob.pull;
        delete providerJob.pull_reason;
        delete providerJob.verificationHistory;
        delete providerJob.requisitionEvidenceHistory;
        delete providerJob.legacyRequisitionIds;
        delete providerJob.urlHistory;
        delete providerJob.appearanceTrackingSince;
        delete providerJob.reappearanceHistory;
        delete providerJob.appearanceCoverageGaps;
        delete providerJob.missingSince;
        if (existing) {
          const previous = existing.requisitionEvidence;
          const next = providerJob.requisitionEvidence;
          const sameEvidence = previous && next && JSON.stringify({ ...previous, observedAt: "" }) === JSON.stringify({ ...next, observedAt: "" });
          const history = [...existing.requisitionEvidenceHistory ?? []];
          if (previous && !sameEvidence) history.push(previous);
          const legacy = [...existing.legacyRequisitionIds ?? []];
          const urls = [...existing.urlHistory ?? []];
          const reappearances = [...existing.reappearanceHistory ?? []];
          const gaps = (existing.appearanceCoverageGaps ?? []).map((gap) =>
            gap.recoveredAt ? gap : { ...gap, recoveredAt: timestamp },
          );
          if (existing.status === "possibly-closed" || existing.missingSince) {
            reappearances.push({ missingAt: existing.missingSince, reappearedAt: timestamp });
          }
          if (existing.sourceUrl !== providerJob.sourceUrl || existing.applyUrl !== providerJob.applyUrl) {
            urls.push({ sourceUrl: existing.sourceUrl, applyUrl: existing.applyUrl, observedAt: existing.lastSeenAt });
          }
          if (!previous && existing.requisitionId && existing.requisitionId !== providerJob.requisitionId && !legacy.includes(existing.requisitionId)) {
            legacy.push(existing.requisitionId);
          }
          store.jobs[index] = {
            ...providerJob,
            requisitionEvidence: sameEvidence ? previous : next,
            requisitionEvidenceHistory: history.length ? history : undefined,
            legacyRequisitionIds: legacy.length ? legacy : undefined,
            urlHistory: urls.length ? urls : undefined,
            appearanceTrackingSince: existing.appearanceTrackingSince ?? timestamp,
            reappearanceHistory: reappearances.length ? reappearances : undefined,
            appearanceCoverageGaps: gaps.length ? gaps : undefined,
            discoveredAt: existing.discoveredAt,
            lastSeenAt: timestamp,
            status: existing.status === "possibly-closed"
              ? existing.statusBeforeClosure ?? "new"
              : existing.status,
            verificationHistory: existing.verificationHistory,
            pull: existing.pull,
            pull_reason: existing.pull_reason,
          };
        } else {
          store.jobs.push({ ...providerJob, lastSeenAt: timestamp, appearanceTrackingSince: timestamp });
        }
      }
      for (const job of store.jobs) {
        if (source.providerId !== "usajobs" && job.sourceId === source.id && !ids.has(job.id) &&
            !(job.sourceJobId && rejectedIds.has(job.sourceJobId))) {
          job.appearanceCoverageGaps = job.appearanceCoverageGaps?.map((gap) =>
            gap.recoveredAt ? gap : { ...gap, recoveredAt: timestamp },
          );
          job.appearanceTrackingSince = job.appearanceTrackingSince ?? timestamp;
          job.missingSince = job.missingSince ?? timestamp;
          if (job.status !== "possibly-closed") {
            job.statusBeforeClosure = job.status;
            job.status = "possibly-closed";
          }
        }
      }
      setSourceState(store.sources, {
        sourceId: source.id,
        providerId: source.providerId,
        boardId: source.boardId,
        employerId: source.employerId,
        requisitionNamespace: source.requisitionNamespace,
        lastAttemptAt: timestamp,
        lastSuccessfulAt: timestamp,
        rejectedRecords: rejected.length ? rejected : undefined,
      });
    });
  }

  async failedRefresh(source: ConfiguredJobSource, timestamp: string, error: string): Promise<void> {
    await this.update((store) => {
      assertSameBoard(store.sources, source);
      const existing = store.sources.find((item) => item.sourceId === source.id);
      for (const job of store.jobs) {
        if (job.sourceId !== source.id || !job.appearanceTrackingSince) continue;
        const gaps = job.appearanceCoverageGaps ?? [];
        if (!gaps.some((gap) => !gap.recoveredAt)) {
          job.appearanceCoverageGaps = [...gaps, { startedAt: timestamp }];
        }
      }
      setSourceState(store.sources, {
        sourceId: source.id,
        providerId: source.providerId,
        boardId: source.boardId,
        employerId: source.employerId,
        requisitionNamespace: source.requisitionNamespace,
        lastAttemptAt: timestamp,
        lastSuccessfulAt: existing?.lastSuccessfulAt,
        error,
        rejectedRecords: existing?.rejectedRecords,
      });
    });
  }

  private async update(action: (store: z.infer<typeof storeSchema>) => void): Promise<void> {
    const operation = this.queue.then(async () => {
      const store = await this.read();
      action(store);
      const content = JSON.stringify(storeSchema.parse(store), null, 2) + "\n";
      await mkdir(path.dirname(this.filePath), { recursive: true });
      const temporaryPath = `${this.filePath}.${randomUUID()}.tmp`;
      let exists = false;
      try {
        await writeFile(temporaryPath, content, { encoding: "utf8", flag: "wx" });
        exists = true;
        await rename(temporaryPath, this.filePath);
        exists = false;
      } finally {
        if (exists) await unlink(temporaryPath);
      }
    });
    this.queue = operation.catch(() => {});
    await operation;
  }

  private async read(): Promise<z.infer<typeof storeSchema>> {
    try {
      return storeSchema.parse(JSON.parse(await readFile(this.filePath, "utf8")));
    } catch (error) {
      if (isMissing(error)) return { schemaVersion: 1, jobs: [], sources: [] };
      throw error;
    }
  }
}

function isMissing(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}

function assertSameBoard(states: SourceState[], source: ConfiguredJobSource): void {
  const existing = states.find((item) => item.sourceId === source.id);
  if (existing && (existing.providerId !== source.providerId || existing.boardId !== source.boardId ||
      (existing.employerId !== undefined && existing.employerId !== source.employerId) ||
      (existing.requisitionNamespace !== undefined && existing.requisitionNamespace !== source.requisitionNamespace))) {
    throw new Error(`Source "${source.id}" changed board identity; use a new source ID.`);
  }
}

function assertActiveObservation(job: DiscoveryJob, eventId: string): JobVerificationEvent {
  const history = job.verificationHistory ?? [];
  const event = history.find((item) => item.id === eventId);
  if (!event || event.kind === "retraction" || history.some((item) => item.referencesEventId === eventId)) {
    throw new Error("Verification observation not found or already corrected/retracted.");
  }
  return event;
}

function setSourceState(states: SourceState[], state: SourceState): void {
  const index = states.findIndex((item) => item.sourceId === state.sourceId);
  if (index < 0) states.push(state);
  else states[index] = state;
}
