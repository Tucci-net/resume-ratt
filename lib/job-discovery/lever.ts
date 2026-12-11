import { z } from "zod";
import type { JobSourceAdapter } from "./adapter";
import { ConfiguredJobSourceSchema, NormalizedJobSchema } from "./model";
import type { ConfiguredJobSource, NormalizedJob } from "./model";
import { jobDescriptionText } from "./text";

const leverJobSchema = z.object({
  id: z.string().trim().min(1),
  text: z.string().trim().min(1),
  categories: z.object({
    location: z.string().nullable().optional(),
    commitment: z.string().nullable().optional(),
  }).optional(),
  descriptionPlain: z.string().nullable().optional(),
  additionalPlain: z.string().nullable().optional(),
  lists: z.array(z.object({
    text: z.string().optional(),
    content: z.string().optional(),
  })).optional(),
  hostedUrl: z.string().url(),
  applyUrl: z.string().url(),
  createdAt: z.number().int().nonnegative().optional(),
  salaryRange: z.object({
    min: z.number().nonnegative().nullable().optional(),
    max: z.number().nonnegative().nullable().optional(),
    currency: z.string().nullable().optional(),
    interval: z.string().nullable().optional(),
  }).nullable().optional(),
});
type LeverJob = z.infer<typeof leverJobSchema>;
const pageSize = 100;

export class LeverAdapter implements JobSourceAdapter<LeverJob> {
  readonly providerId = "lever";

  constructor(
    private readonly request: typeof fetch = fetch,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async fetchJobs(source: ConfiguredJobSource): Promise<LeverJob[]> {
    const valid = ConfiguredJobSourceSchema.parse(source);
    if (valid.providerId !== this.providerId) {
      throw new Error("Lever adapter received an incompatible source.");
    }
    const jobs: LeverJob[] = [];
    const ids = new Set<string>();
    for (let page = 0; page < 100; page++) {
      const url = new URL(
        `https://api.lever.co/v0/postings/${encodeURIComponent(valid.boardId)}`,
      );
      url.searchParams.set("mode", "json");
      url.searchParams.set("skip", String(page * pageSize));
      url.searchParams.set("limit", String(pageSize));
      const response = await this.request(url, {
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(30000),
        cache: "no-store",
        redirect: "error",
      });
      if (!response.ok) {
        throw new Error(`Lever request failed: HTTP ${response.status}.`);
      }
      const items = z.array(leverJobSchema).max(pageSize).parse(await response.json());
      for (const item of items) {
        if (ids.has(item.id)) {
          throw new Error("Lever returned duplicate jobs across pages.");
        }
        ids.add(item.id);
        jobs.push(item);
      }
      if (items.length < pageSize) return jobs;
    }
    throw new Error("Lever pagination exceeded the safety limit.");
  }

  normalizeJob(raw: LeverJob, source: ConfiguredJobSource): NormalizedJob {
    const valid = ConfiguredJobSourceSchema.parse(source);
    if (valid.providerId !== this.providerId) {
      throw new Error("Lever adapter received an incompatible source.");
    }
    const job = leverJobSchema.parse(raw);
    const timestamp = this.now().toISOString();
    const description = [
      job.descriptionPlain,
      ...job.lists?.flatMap((list) => [list.text, list.content ? jobDescriptionText(list.content) : undefined]) ?? [],
      job.additionalPlain,
    ].filter(Boolean).join("\n");
    const salary = job.salaryRange;
    return NormalizedJobSchema.parse({
      id: `${valid.id}:${job.id}`,
      companyName: valid.companyName,
      employerId: valid.employerId,
      title: job.text,
      location: job.categories?.location || undefined,
      employment_type: job.categories?.commitment?.trim() || undefined,
      description: description || undefined,
      providerId: this.providerId,
      sourceId: valid.id,
      sourceJobId: job.id,
      sourceUrl: job.hostedUrl,
      applyUrl: job.applyUrl,
      firstPublishedAt: job.createdAt === undefined
        ? undefined
        : new Date(job.createdAt).toISOString(),
      compensation: salary?.currency && salary.interval &&
        (salary.min != null || salary.max != null)
        ? {
            currency: salary.currency,
            interval: salary.interval,
            minimum: salary.min ?? undefined,
            maximum: salary.max ?? undefined,
          }
        : undefined,
      discoveredAt: timestamp,
      lastSeenAt: timestamp,
      status: "new",
    });
  }
}
