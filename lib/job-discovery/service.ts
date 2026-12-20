import { GreenhouseAdapter } from "./greenhouse";
import { LeverAdapter } from "./lever";
import { JsonJobRepository } from "./repository";
import type { ConfiguredJobSource, DiscoveryJob, EmployerAttestation, NormalizedJob, VerificationObservation } from "./model";

export class JobDiscoveryService {
  private running = false;

  constructor(
    private readonly repository: JsonJobRepository,
    private readonly adapters = {
      greenhouse: new GreenhouseAdapter(),
      lever: new LeverAdapter(),
    },
    private readonly now: () => Date = () => new Date(),
  ) {}

  async refresh(sources: ConfiguredJobSource[]): Promise<void> {
    if (this.running) throw new Error("A job refresh is already running.");
    this.running = true;
    try {
      for (const source of sources.filter((item) => item.enabled)) {
        let jobs: NormalizedJob[];
        try {
          if (source.providerId === "greenhouse") {
            const raw = await this.adapters.greenhouse.fetchJobs(source);
            jobs = raw.map((job) => this.adapters.greenhouse.normalizeJob(job, source));
          } else if (source.providerId === "lever") {
            const raw = await this.adapters.lever.fetchJobs(source);
            jobs = raw.map((job) => this.adapters.lever.normalizeJob(job, source));
          } else {
            throw new Error(`Provider "${source.providerId}" is not implemented.`);
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          await this.repository.failedRefresh(source, this.now().toISOString(), message);
          continue;
        }
        await this.repository.successfulRefresh(source, jobs, this.now().toISOString());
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
