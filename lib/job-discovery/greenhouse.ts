import { z } from "zod";
import type { JobSourceAdapter } from "./adapter";
import {
  ConfiguredJobSourceSchema,
  NormalizedJobSchema,
} from "./model";
import type { ConfiguredJobSource, NormalizedJob } from "./model";
import { jobDescriptionText } from "./text";

const greenhouseJobSchema = z.object({
  id: z.number().int().positive(),
  title: z.string().trim().min(1),
  requisition_id: z.string().nullable().optional(),
  location: z.object({ name: z.string() }).nullable().optional(),
  absolute_url: z.string().url(),
  content: z.string().nullable().optional(),
  first_published: z.string().datetime({ offset: true }).nullable().optional(),
  updated_at: z.string().datetime({ offset: true }).nullable().optional(),
});
const responseSchema = z.object({
  // Only identity is validated here; each record is fully validated in normalizeJob so one
  // malformed posting cannot fail the whole board.
  jobs: z.array(z.object({ id: z.number().int().positive() }).passthrough()),
  meta: z.object({ total: z.number().int().nonnegative() }),
});
type GreenhouseRawJob = z.infer<typeof responseSchema>["jobs"][number];

export class GreenhouseAdapter implements JobSourceAdapter<GreenhouseRawJob> {
  readonly providerId = "greenhouse";

  constructor(
    private readonly request: typeof fetch = fetch,
    private readonly now: () => Date = () => new Date(),
  ) {}

  rawJobId(raw: GreenhouseRawJob): string {
    return String(raw.id);
  }

  async fetchJobs(source: ConfiguredJobSource): Promise<GreenhouseRawJob[]> {
    const valid = ConfiguredJobSourceSchema.parse(source);
    if (valid.providerId !== this.providerId) {
      throw new Error("Greenhouse adapter received an incompatible source.");
    }
    const url = new URL(
      `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(valid.boardId)}/jobs`,
    );
    url.searchParams.set("content", "true");
    const response = await this.request(url, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(30000),
      cache: "no-store",
      redirect: "error",
    });
    if (!response.ok) {
      throw new Error(`Greenhouse request failed: HTTP ${response.status}.`);
    }
    const result = responseSchema.parse(await response.json());
    if (result.jobs.length !== result.meta.total) {
      throw new Error("Greenhouse returned an incomplete jobs list.");
    }
    if (new Set(result.jobs.map((job) => job.id)).size !== result.jobs.length) {
      throw new Error("Greenhouse returned duplicate jobs.");
    }
    return result.jobs;
  }

  normalizeJob(raw: GreenhouseRawJob, source: ConfiguredJobSource): NormalizedJob {
    const validSource = ConfiguredJobSourceSchema.parse(source);
    if (validSource.providerId !== this.providerId) {
      throw new Error("Greenhouse adapter received an incompatible source.");
    }
    const job = greenhouseJobSchema.parse(raw);
    const timestamp = this.now().toISOString();
    return NormalizedJobSchema.parse({
      id: `${validSource.id}:${job.id}`,
      companyName: validSource.companyName,
      employerId: validSource.employerId,
      title: job.title,
      location: job.location?.name?.trim() || undefined,
      description: job.content ? jobDescriptionText(job.content) || undefined : undefined,
      providerId: this.providerId,
      sourceId: validSource.id,
      sourceJobId: String(job.id),
      requisitionId: job.requisition_id?.trim() || undefined,
      requisitionEvidence: job.requisition_id?.trim() && validSource.employerId && validSource.requisitionNamespace
        ? {
            employerId: validSource.employerId,
            namespace: validSource.requisitionNamespace,
            rawValue: job.requisition_id,
            value: job.requisition_id.trim(),
            sourceId: validSource.id,
            sourceField: "requisition_id",
            sourceUrl: job.absolute_url,
            observedAt: timestamp,
          }
        : undefined,
      sourceUrl: job.absolute_url,
      applyUrl: job.absolute_url,
      firstPublishedAt: job.first_published || undefined,
      updatedAt: job.updated_at || undefined,
      discoveredAt: timestamp,
      lastSeenAt: timestamp,
      status: "new",
    });
  }
}
