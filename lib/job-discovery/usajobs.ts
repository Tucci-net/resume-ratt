import { z } from "zod";
import type { JobSourceAdapter } from "./adapter";
import { ConfiguredJobSourceSchema, NormalizedJobSchema } from "./model";
import type { ConfiguredJobSource, NormalizedJob } from "./model";
import { jobDescriptionText } from "./text";

const optionalText = z.string().nullable().optional();
const nonemptyText = z.string().refine((value) => value.trim().length > 0);
const itemSchema = z.object({
  MatchedObjectId: nonemptyText,
  MatchedObjectDescriptor: z.object({
    PositionID: optionalText,
    PositionTitle: nonemptyText,
    PositionURI: z.string().url(),
    ApplyURI: z.array(z.string().url()).nullable().optional(),
    OrganizationName: nonemptyText,
    PositionLocationDisplay: optionalText,
    PublicationStartDate: optionalText,
    ApplicationCloseDate: optionalText,
    QualificationSummary: optionalText,
    PositionSchedule: z.array(z.object({ Name: optionalText }).passthrough()).nullable().optional(),
    PositionRemuneration: z.array(z.object({
      MinimumRange: optionalText,
      MaximumRange: optionalText,
      RateIntervalCode: optionalText,
      Description: optionalText,
    }).passthrough()).nullable().optional(),
    PositionFormattedDescription: z.array(z.object({ Content: optionalText }).passthrough()).nullable().optional(),
    UserArea: z.object({
      Details: z.object({
        JobSummary: optionalText,
        MajorDuties: z.union([z.string(), z.array(z.string())]).nullable().optional(),
        Requirements: optionalText,
        Education: optionalText,
      }).passthrough().nullable().optional(),
    }).passthrough().nullable().optional(),
  }).passthrough(),
}).passthrough();

const responseSchema = z.object({
  SearchResult: z.object({
    SearchResultCount: z.number().int().nonnegative(),
    SearchResultCountAll: z.number().int().nonnegative(),
    // Only identity is validated while paging; normalizeJob validates each full record.
    SearchResultItems: z.array(z.object({ MatchedObjectId: nonemptyText }).passthrough()),
  }),
});
type USAJobsItem = z.infer<typeof itemSchema>;
type USAJobsRawItem = z.infer<typeof responseSchema>["SearchResult"]["SearchResultItems"][number];

function sourceConfig(source: ConfiguredJobSource) {
  const valid = ConfiguredJobSourceSchema.parse(source);
  const search = valid.search;
  if (valid.providerId !== "usajobs" || valid.boardId !== "usajobs" ||
      valid.employerId || valid.requisitionNamespace || !search ||
      ![search.keyword, search.locationName, search.organization, search.jobCategoryCode].some(Boolean)) {
    throw new Error("USAJOBS requires boardId usajobs and at least one search filter; employer identity must not be assigned to a search.");
  }
  return { ...valid, search };
}

function date(value: string | null | undefined): string | undefined {
  if (!value?.trim()) return undefined;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) throw new Error("USAJOBS returned an invalid date.");
  return parsed.toISOString();
}

function amount(value: string | null | undefined): number | undefined {
  if (!value?.trim()) return undefined;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) throw new Error("USAJOBS returned an invalid salary.");
  return parsed;
}

export class USAJobsAdapter implements JobSourceAdapter<USAJobsRawItem> {
  readonly providerId = "usajobs";

  constructor(
    private readonly request: typeof fetch = fetch,
    private readonly now: () => Date = () => new Date(),
    private readonly credentials: () => { email?: string; key?: string } = () => ({
      email: process.env.USAJOBS_USER_AGENT,
      key: process.env.USAJOBS_API_KEY,
    }),
  ) {}

  rawJobId(raw: USAJobsRawItem): string {
    return raw.MatchedObjectId;
  }

  async fetchJobs(source: ConfiguredJobSource): Promise<USAJobsRawItem[]> {
    const valid = sourceConfig(source);
    const { email, key } = this.credentials();
    if (!email?.trim() || !key?.trim()) throw new Error("USAJOBS credentials are not configured.");
    const pageSize = valid.search.resultsPerPage ?? 100;
    const jobs = new Map<string, USAJobsRawItem>();
    let total: number | undefined;
    let received = 0;
    for (let page = 1; page <= 100; page++) {
      const url = new URL("https://data.usajobs.gov/api/Search");
      const parameters = {
        Keyword: valid.search.keyword,
        LocationName: valid.search.locationName,
        Organization: valid.search.organization,
        JobCategoryCode: valid.search.jobCategoryCode,
        ResultsPerPage: String(pageSize),
        Page: String(page),
        Fields: "Full",
      };
      for (const [name, value] of Object.entries(parameters)) {
        if (value) url.searchParams.set(name, value);
      }
      let response: Response;
      try {
        response = await this.request(url, {
          headers: { Host: "data.usajobs.gov", "User-Agent": email, "Authorization-Key": key, Accept: "application/json" },
          signal: AbortSignal.timeout(30000),
          cache: "no-store",
          redirect: "error",
        });
      } catch {
        throw new Error("USAJOBS request failed.");
      }
      if (!response.ok) throw new Error(`USAJOBS request failed: HTTP ${response.status}.`);
      let body: unknown;
      try {
        body = await response.json();
      } catch {
        throw new Error("USAJOBS returned invalid JSON.");
      }
      const parsed = responseSchema.safeParse(body);
      if (!parsed.success) throw new Error("USAJOBS returned an incomplete or invalid response.");
      const result = parsed.data.SearchResult;
      total ??= result.SearchResultCountAll;
      if (result.SearchResultCountAll !== total || result.SearchResultCount !== result.SearchResultItems.length ||
          result.SearchResultItems.length !== Math.min(pageSize, total - received)) {
        throw new Error("USAJOBS pagination changed or returned incomplete results.");
      }
      for (const item of result.SearchResultItems) {
        if (!jobs.has(item.MatchedObjectId)) jobs.set(item.MatchedObjectId, item);
      }
      received += result.SearchResultItems.length;
      if (received === total) return [...jobs.values()];
    }
    throw new Error("USAJOBS pagination exceeded the safety limit.");
  }

  normalizeJob(raw: USAJobsRawItem | USAJobsItem, source: ConfiguredJobSource): NormalizedJob {
    const valid = sourceConfig(source);
    const item = itemSchema.parse(raw);
    const job = item.MatchedObjectDescriptor;
    const details = job.UserArea?.Details;
    const description = [
      details?.JobSummary,
      ...(Array.isArray(details?.MajorDuties) ? details.MajorDuties : [details?.MajorDuties]),
      details?.Requirements, details?.Education,
      job.QualificationSummary,
      ...job.PositionFormattedDescription?.map((part) => part.Content) ?? [],
    ].filter((part): part is string => Boolean(part?.trim())).map(jobDescriptionText).join("\n\n");
    const salary = job.PositionRemuneration?.[0];
    const minimum = amount(salary?.MinimumRange);
    const maximum = amount(salary?.MaximumRange);
    const interval = salary?.RateIntervalCode === "PA" ? "year" : salary?.Description?.trim();
    const timestamp = this.now().toISOString();
    return NormalizedJobSchema.parse({
      id: `${valid.id}:${item.MatchedObjectId}`,
      companyName: job.OrganizationName,
      title: job.PositionTitle,
      location: job.PositionLocationDisplay?.trim() || undefined,
      employment_type: job.PositionSchedule?.map((schedule) => schedule.Name?.trim()).filter(Boolean).join(", ") || undefined,
      description: description || undefined,
      providerId: this.providerId,
      sourceId: valid.id,
      sourceJobId: item.MatchedObjectId,
      requisitionId: job.PositionID?.trim() || undefined,
      sourceUrl: job.PositionURI,
      applyUrl: job.ApplyURI?.[0] ?? job.PositionURI,
      firstPublishedAt: date(job.PublicationStartDate),
      closingDate: date(job.ApplicationCloseDate),
      compensation: interval && (minimum !== undefined || maximum !== undefined)
        ? { interval, minimum, maximum }
        : undefined,
      rawSource: { providerId: this.providerId, search: valid.search, item },
      discoveredAt: timestamp,
      lastSeenAt: timestamp,
      status: "new",
    });
  }
}
