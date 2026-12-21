import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { DiscoveryJob } from "../job-discovery/model";
import { JobRequirementInputSchema, JobRequirementSchema, JobRequirementUpdateSchema } from "./model";
import type { JobRequirement, JobRequirementInput, JobRequirementUpdate } from "./model";
import { sourceExcerptExists } from "./suggestions";

const storeSchema = z.object({
  schemaVersion: z.literal(1),
  requirements: z.array(JobRequirementSchema),
}).strict();
type Store = z.infer<typeof storeSchema>;

export class JobRequirementError extends Error {
  constructor(message: string, readonly status: 400 | 404 | 409, readonly existingId?: string) {
    super(message);
  }
}

/** Stored separately from jobs.json so provider refreshes can never rewrite reviewed requirements. */
export class JsonJobRequirementRepository {
  private queue: Promise<void> = Promise.resolve();

  constructor(private readonly filePath: string, private readonly now: () => Date = () => new Date()) {}

  async list(jobId: string): Promise<JobRequirement[]> {
    await this.queue;
    return (await this.read()).requirements.filter((requirement) => requirement.jobId === jobId);
  }

  async create(value: JobRequirementInput, job: DiscoveryJob): Promise<JobRequirement> {
    const input = JobRequirementInputSchema.parse(value);
    if (input.jobId !== job.id) throw new JobRequirementError("Requirement job ID does not match the selected job.", 400);
    const origin = input.origin;
    if (origin.type === "source-field" && !sourceExcerptExists(job, origin.field, origin.excerpt)) {
      throw new JobRequirementError("The excerpt is not present in the stored source field for this job.", 400);
    }
    let created: JobRequirement | undefined;
    await this.write((store) => {
      const existing = origin.type === "source-field" && store.requirements.find((requirement) =>
        requirement.jobId === input.jobId && requirement.origin.type === "source-field" &&
        requirement.origin.field === origin.field && requirement.origin.excerpt === origin.excerpt);
      if (existing) throw new JobRequirementError("This source excerpt has already been reviewed.", 409, existing.id);
      const timestamp = this.now().toISOString();
      created = JobRequirementSchema.parse({
        id: randomUUID(),
        jobId: input.jobId,
        text: input.text,
        kind: input.kind,
        status: input.status,
        origin: origin.type === "source-field"
          ? { ...origin, observedAt: "lastSeenAt" in job && job.lastSeenAt ? job.lastSeenAt : timestamp }
          : origin,
        createdAt: timestamp,
        updatedAt: timestamp,
      });
      store.requirements.push(created);
    });
    return created!;
  }

  /** Edits the reviewed text, kind, or decision; the source origin and excerpt are immutable. */
  async update(value: JobRequirementUpdate): Promise<JobRequirement> {
    const change = JobRequirementUpdateSchema.parse(value);
    let updated: JobRequirement | undefined;
    await this.write((store) => {
      const index = store.requirements.findIndex((requirement) => requirement.id === change.id);
      const current = store.requirements[index];
      if (!current) throw new JobRequirementError("Requirement not found.", 404);
      updated = JobRequirementSchema.parse({
        ...current,
        ...(change.text !== undefined ? { text: change.text } : {}),
        ...(change.kind !== undefined ? { kind: change.kind } : {}),
        ...(change.status !== undefined ? { status: change.status } : {}),
        updatedAt: this.now().toISOString(),
      });
      store.requirements[index] = updated;
    });
    return updated!;
  }

  private async write(action: (store: Store) => void): Promise<void> {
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

  private async read(): Promise<Store> {
    try {
      return storeSchema.parse(JSON.parse(await readFile(this.filePath, "utf8")));
    } catch (error) {
      if (typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT") {
        return { schemaVersion: 1, requirements: [] };
      }
      throw error;
    }
  }
}
