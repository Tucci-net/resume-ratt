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
  location: z.object({ name: z.string() }).nullable().optional(),
  absolute_url: z.string().url(),
  content: z.string().nullable().optional(),
  first_published: z.string().datetime({ offset: true }).nullable().optional(),
  updated_at: z.string().datetime({ offset: true }).nullable().optional(),
});
const responseSchema = z.object({
  jobs: z.array(greenhouseJobSchema),
  meta: z.object({ total: z.number().int().nonnegative() }),
});
type GreenhouseJob = z.infer<typeof greenhouseJobSchema>;

export class GreenhouseAdapter implements JobSourceAdapter<GreenhouseJob> {
  readonly providerId = "greenhouse";

  constructor(
    private readonly request: typeof fetch = fetch,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async fetchJobs(source: ConfiguredJobSource): Promise<GreenhouseJob[]> {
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

  normalizeJob(raw: GreenhouseJob, source: ConfiguredJobSource): NormalizedJob {
    const validSource = ConfiguredJobSourceSchema.parse(source);
    if (validSource.providerId !== this.providerId) {
      throw new Error("Greenhouse adapter received an incompatible source.");
    }
    const job = greenhouseJobSchema.parse(raw);
    const timestamp = this.now().toISOString();
    return NormalizedJobSchema.parse({
      id: `${validSource.id}:${job.id}`,
      companyName: validSource.companyName,
      title: job.title,
      location: job.location?.name || undefined,
      description: job.content ? jobDescriptionText(job.content) || undefined : undefined,
      providerId: this.providerId,
      sourceId: validSource.id,
      sourceJobId: String(job.id),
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
