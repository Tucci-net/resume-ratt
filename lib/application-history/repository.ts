import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { DiscoveryJob } from "../job-discovery/model";
import { ApplicationEventSchema, ApplicationSchema, ApplicationStoreSchema, ResumeSnapshotLinkSchema, activeEvents } from "./model";
import type { Application, ApplicationContext, EventValue } from "./model";

export class ApplicationInputError extends Error {}

export class JsonApplicationRepository {
  private readonly queues = new Map<string, Promise<void>>();

  constructor(private readonly directory: string, private readonly now: () => Date = () => new Date()) {}

  async list(profileId: string): Promise<Application[]> {
    this.validateProfile(profileId);
    await this.queues.get(profileId);
    return (await this.read(profileId)).applications;
  }

  async create(profileId: string, job: DiscoveryJob, boardId: string | undefined, type: "STARTED" | "SUBMITTED", occurredAt?: string, resumeSnapshot?: z.infer<typeof ResumeSnapshotLinkSchema>, applicationContext?: ApplicationContext): Promise<Application> {
    const recordedAt = this.now().toISOString();
    this.validateOccurredAt(occurredAt, recordedAt);
    const opening = job.sourceKind === "pasted" ? {
      sourceKind: "pasted" as const,
      title: job.title,
      jobId: job.id,
      description: job.description,
      discoveredAt: job.discoveredAt,
      lastSeenAt: job.lastSeenAt,
      ...(job.companyName ? { employerName: job.companyName } : {}),
      ...(job.location ? { location: job.location } : {}),
      ...(job.userProvidedUrl ? { userProvidedUrl: job.userProvidedUrl } : {}),
    } : job.sourceKind === "url" ? {
      sourceKind: "url" as const,
      title: job.title,
      jobId: job.id,
      description: job.description,
      discoveredAt: job.discoveredAt,
      lastSeenAt: job.lastSeenAt,
      ...(job.companyName ? { employerName: job.companyName } : {}),
      ...(job.location ? { location: job.location } : {}),
      ...(job.firstPublishedAt ? { firstPublishedAt: job.firstPublishedAt } : {}),
      urlImport: job.urlImport,
    } : {
      sourceKind: "provider" as const,
      employerId: job.employerId, employerName: job.companyName, title: job.title, location: job.location,
      jobId: job.id, sourceId: job.sourceId, providerId: job.providerId, boardId, sourceJobId: job.sourceJobId,
      sourceUrl: job.sourceUrl, applyUrl: job.applyUrl, urlHistory: job.urlHistory,
      requisitionId: job.requisitionId, requisitionEvidence: job.requisitionEvidence,
      legacyRequisitionIds: job.legacyRequisitionIds,
      requisitionEvidenceHistory: job.requisitionEvidenceHistory, discoveredAt: job.discoveredAt,
      lastSeenAt: job.lastSeenAt, firstPublishedAt: job.firstPublishedAt,
      appearanceTrackingSince: job.appearanceTrackingSince, reappearanceHistory: job.reappearanceHistory,
      missingSince: job.missingSince,
      appearanceCoverageGaps: job.appearanceCoverageGaps,
    };
    const application = ApplicationSchema.parse({
      id: randomUUID(), profileId, createdAt: recordedAt, createdBy: "USER", opening, resumeSnapshot, applicationContext,
      events: [{ id: randomUUID(), type, recordedAt, ...(occurredAt ? { occurredAt } : {}) }],
    });
    await this.update(profileId, (applications) => { applications.push(application); });
    return application;
  }

  async append(profileId: string, applicationId: string, input: EventValue | {
    type: "CORRECTION"; referencesEventId: string; reason: string; replacement: EventValue;
  } | {
    type: "RETRACTION"; referencesEventId: string; reason: string;
  } | {
    type: "RESUME_SNAPSHOT_LINKED"; snapshot: z.infer<typeof ResumeSnapshotLinkSchema>;
  } | {
    type: "FOLLOW_UP_PLANNED"; dueAt: string; note?: string;
  } | {
    type: "FOLLOW_UP_DONE"; occurredAt?: string; followUpEventId?: string; note?: string;
  }): Promise<Application> {
    const recordedAt = this.now().toISOString();
    const occurredAt = input.type === "CORRECTION" ? input.replacement.occurredAt
      : input.type === "RETRACTION" || input.type === "RESUME_SNAPSHOT_LINKED" || input.type === "FOLLOW_UP_PLANNED" ? undefined : input.occurredAt;
    this.validateOccurredAt(occurredAt, recordedAt);
    const event = ApplicationEventSchema.parse({ ...input, id: randomUUID(), recordedAt });
    let updated: Application | undefined;
    await this.update(profileId, (applications) => {
      const application = applications.find((item) => item.id === applicationId);
      if (!application) throw new ApplicationInputError("Application not found in this profile.");
      if (event.type === "RESUME_SNAPSHOT_LINKED" &&
          (application.resumeSnapshot?.id === event.snapshot.id ||
            application.events.some((item) => item.type === "RESUME_SNAPSHOT_LINKED" && item.snapshot.id === event.snapshot.id))) {
        updated = application;
        return;
      }
      if ((event.type === "CORRECTION" || event.type === "RETRACTION") &&
          !activeEvents(application).some((item) => item.id === event.referencesEventId)) {
        throw new ApplicationInputError("Event not found or already corrected/retracted.");
      }
      if (event.type === "FOLLOW_UP_DONE" && event.followUpEventId) {
        if (!application.events.some((item) => item.type === "FOLLOW_UP_PLANNED" && item.id === event.followUpEventId)) {
          throw new ApplicationInputError("Planned follow-up not found.");
        }
        if (application.events.some((item) => item.type === "FOLLOW_UP_DONE" && item.followUpEventId === event.followUpEventId)) {
          throw new ApplicationInputError("This follow-up is already marked done.");
        }
      }
      application.events.push(event);
      updated = ApplicationSchema.parse(application);
    });
    return updated!;
  }

  private async update(profileId: string, action: (applications: Application[]) => void): Promise<void> {
    this.validateProfile(profileId);
    const previous = this.queues.get(profileId) ?? Promise.resolve();
    const operation = previous.then(async () => {
      const store = await this.read(profileId);
      action(store.applications);
      const content = `${JSON.stringify(ApplicationStoreSchema.parse(store), null, 2)}\n`;
      await mkdir(this.directory, { recursive: true });
      const target = this.filePath(profileId);
      const temporary = `${target}.${randomUUID()}.tmp`;
      let exists = false;
      try {
        await writeFile(temporary, content, { encoding: "utf8", flag: "wx" });
        exists = true;
        await rename(temporary, target);
        exists = false;
      } finally {
        if (exists) await unlink(temporary);
      }
    });
    this.queues.set(profileId, operation.catch(() => {}));
    await operation;
  }

  private async read(profileId: string): Promise<z.infer<typeof ApplicationStoreSchema>> {
    try {
      const store = ApplicationStoreSchema.parse(JSON.parse(await readFile(this.filePath(profileId), "utf8")));
      if (store.profileId !== profileId) throw new ApplicationInputError("Application store profile mismatch.");
      return store;
    } catch (error) {
      if (typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT") {
        return { schemaVersion: 1, profileId, applications: [] };
      }
      throw error;
    }
  }

  private validateProfile(profileId: string): void {
    if (!/^[a-z0-9][a-z0-9-]*$/.test(profileId)) throw new ApplicationInputError("A valid profile is required.");
  }

  private filePath(profileId: string): string {
    return path.join(this.directory, `${profileId}.json`);
  }

  private validateOccurredAt(value: string | undefined, recordedAt: string): void {
    if (value && Date.parse(value) > Date.parse(recordedAt)) throw new ApplicationInputError("Event occurrence cannot be in the future.");
  }
}
