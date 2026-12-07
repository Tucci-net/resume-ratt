import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { JobStatusSchema, NormalizedJobSchema, JobVerificationEventSchema, VerificationObservationSchema, PullSchema } from "./model";
import type { ConfiguredJobSource, JobStatus, NormalizedJob, JobVerificationEvent, VerificationObservation } from "./model";

const sourceStateSchema = z.object({
  sourceId: z.string(),
  providerId: z.string(),
  boardId: z.string(),
  lastSuccessfulAt: z.string().datetime({ offset: true }).optional(),
  lastAttemptAt: z.string().datetime({ offset: true }),
  error: z.string().optional(),
});
const storeSchema = z.object({
  schemaVersion: z.literal(1),
  jobs: z.array(NormalizedJobSchema),
  sources: z.array(sourceStateSchema),
});
export type SourceState = z.infer<typeof sourceStateSchema>;

export interface JobRepository {
  upsert(job: NormalizedJob): Promise<void>;
  get(id: string): Promise<NormalizedJob | null>;
  list(): Promise<NormalizedJob[]>;
  setStatus(id: string, status: JobStatus): Promise<void>;
  setPull(id: string, pull: number | null, reason: string | null): Promise<void>;
  appendVerificationEvent(jobId: string, observation: VerificationObservation, checkedUrl: string, userNotes?: string): Promise<NormalizedJob>;
}

export class JsonJobRepository implements JobRepository {
  private queue: Promise<void> = Promise.resolve();

  constructor(private readonly filePath: string) {}

  async list(): Promise<NormalizedJob[]> {
    await this.queue;
    return (await this.read()).jobs;
  }

  async get(id: string): Promise<NormalizedJob | null> {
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
      else store.jobs[index] = valid;
    });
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
  ): Promise<NormalizedJob> {
    VerificationObservationSchema.parse(observation);
    const urlValidated = z.string().url().refine(
      (value) => {
        const protocol = new URL(value).protocol;
        return protocol === "http:" || protocol === "https:";
      },
      "URL must use HTTP or HTTPS.",
    ).parse(checkedUrl);

    let resultJob: NormalizedJob | undefined;
    await this.update((store) => {
      const job = store.jobs.find((item) => item.id === jobId);
      if (!job) throw new Error(`Job "${jobId}" not found.`);

      const event: JobVerificationEvent = {
        id: randomUUID(),
        jobId,
        recordedAt: new Date().toISOString(),
        observation,
        checkedUrl: urlValidated,
        userNotes: userNotes?.trim() || undefined,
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

  async successfulRefresh(
    source: ConfiguredJobSource,
    incoming: NormalizedJob[],
    timestamp: string,
  ): Promise<void> {
    const jobs = z.array(NormalizedJobSchema).parse(incoming);
    const ids = new Set<string>();
    for (const job of jobs) {
      if (job.sourceId !== source.id || job.providerId !== source.providerId || ids.has(job.id)) {
        throw new Error("Source refresh contains invalid or duplicate job identities.");
      }
      ids.add(job.id);
    }
    await this.update((store) => {
      assertSameBoard(store.sources, source);
      for (const job of jobs) {
        const index = store.jobs.findIndex((item) => item.id === job.id);
        const existing = store.jobs[index];
        const providerJob = { ...job };
        delete providerJob.pull;
        delete providerJob.pull_reason;
        if (existing) {
          store.jobs[index] = {
            ...providerJob,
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
          store.jobs.push({ ...providerJob, lastSeenAt: timestamp });
        }
      }
      for (const job of store.jobs) {
        if (job.sourceId === source.id && !ids.has(job.id) && job.status !== "possibly-closed") {
          job.statusBeforeClosure = job.status;
          job.status = "possibly-closed";
        }
      }
      setSourceState(store.sources, {
        sourceId: source.id,
        providerId: source.providerId,
        boardId: source.boardId,
        lastAttemptAt: timestamp,
        lastSuccessfulAt: timestamp,
      });
    });
  }

  async failedRefresh(source: ConfiguredJobSource, timestamp: string, error: string): Promise<void> {
    await this.update((store) => {
      const existing = store.sources.find((item) => item.sourceId === source.id);
      if (existing && (existing.boardId !== source.boardId || existing.providerId !== source.providerId)) {
        throw new Error(`Source "${source.id}" changed board identity; use a new source ID.`);
      }
      setSourceState(store.sources, {
        sourceId: source.id,
        providerId: source.providerId,
        boardId: source.boardId,
        lastAttemptAt: timestamp,
        lastSuccessfulAt: existing?.lastSuccessfulAt,
        error,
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
  if (existing && (existing.providerId !== source.providerId || existing.boardId !== source.boardId)) {
    throw new Error(`Source "${source.id}" changed board identity; use a new source ID.`);
  }
}

function setSourceState(states: SourceState[], state: SourceState): void {
  const index = states.findIndex((item) => item.sourceId === state.sourceId);
  if (index < 0) states.push(state);
  else states[index] = state;
}
