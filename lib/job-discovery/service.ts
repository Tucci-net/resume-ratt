import { z } from "zod";
import type { JobSourceAdapter } from "./adapter";
import { GreenhouseAdapter } from "./greenhouse";
import { LeverAdapter } from "./lever";
import { USAJobsAdapter } from "./usajobs";
import { JsonJobRepository } from "./repository";
import type { RejectedSourceRecord } from "./repository";
import type { ConfiguredJobSource, DiscoveryJob, EmployerAttestation, NormalizedJob, VerificationObservation } from "./model";

function rejectionReason(error: unknown): string {
  if (error instanceof z.ZodError) {
    const fields = [...new Set(error.issues.map((issue) => issue.path.join(".") || "record"))];
    return `Invalid or missing fields: ${fields.slice(0, 8).join(", ")}`;
  }
  return error instanceof Error ? error.message : "Record could not be normalized.";
}

function normalizeEach<TRaw>(adapter: JobSourceAdapter<TRaw>, raw: TRaw[], source: ConfiguredJobSource) {
  const jobs: NormalizedJob[] = [];
  const rejected: RejectedSourceRecord[] = [];
  for (const item of raw) {
    try {
      jobs.push(adapter.normalizeJob(item, source));
    } catch (error) {
      rejected.push({ sourceJobId: adapter.rawJobId(item), reason: rejectionReason(error) });
    }
  }
  return { jobs, rejected, received: raw.length };
}

export class JobDiscoveryService {
  private running = false;

  constructor(
    private readonly repository: JsonJobRepository,
    private readonly adapters = {
      greenhouse: new GreenhouseAdapter(),
      lever: new LeverAdapter(),
    },
    private readonly now: () => Date = () => new Date(),
    private readonly usaJobs: USAJobsAdapter = new USAJobsAdapter(),
  ) {}

  async refresh(sources: ConfiguredJobSource[]): Promise<void> {
    if (this.running) throw new Error("A job refresh is already running.");
    this.running = true;
    try {
      for (const source of sources.filter((item) => item.enabled)) {
        let result: ReturnType<typeof normalizeEach>;
        try {
          if (source.providerId === "greenhouse") {
            result = normalizeEach(this.adapters.greenhouse, await this.adapters.greenhouse.fetchJobs(source), source);
          } else if (source.providerId === "lever") {
            result = normalizeEach(this.adapters.lever, await this.adapters.lever.fetchJobs(source), source);
          } else if (source.providerId === "usajobs") {
            result = normalizeEach(this.usaJobs, await this.usaJobs.fetchJobs(source), source);
          } else {
            throw new Error(`Provider "${source.providerId}" is not implemented.`);
          }
          // USAJOBS searches never mark absent jobs closed, so an empty search result is benign there.
          if (result.received === 0 && source.providerId !== "usajobs") {
            const tracked = (await this.repository.list()).filter((job) =>
              job.sourceKind !== "pasted" && job.sourceKind !== "url" && job.sourceId === source.id && job.status !== "possibly-closed");
            if (tracked.length) {
              throw new Error(`Source returned no jobs while ${tracked.length} tracked job(s) are open; they were not marked closed. Refresh again or verify the board.`);
            }
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          await this.repository.failedRefresh(source, this.now().toISOString(), message);
          continue;
        }
        await this.repository.successfulRefresh(source, result.jobs, this.now().toISOString(), result.rejected);
      }
    } finally {
      this.running = false;
    }
  }

  async recordVerification(
    jobId: string,
    observation: VerificationObservation,
    checkedUrl: string,
    userNotes?: string,
    employerAttestation?: EmployerAttestation,
    correctsEventId?: string,
  ): Promise<DiscoveryJob> {
    return this.repository.appendVerificationEvent(jobId, observation, checkedUrl, userNotes, employerAttestation, correctsEventId);
  }

  async retractVerification(jobId: string, eventId: string, reason: string): Promise<DiscoveryJob> {
    return this.repository.retractVerificationEvent(jobId, eventId, reason);
  }
}
