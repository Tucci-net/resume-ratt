import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { z } from "zod";
import {
  GREENHOUSE_BOARD_TOKEN_PATTERN,
  URL_IMPORT_RAW_LIMIT_BYTES,
  UrlImportedJobSchema,
  UrlImportRetrievedSchema,
  UrlImportSchema,
} from "./model";
import type { DiscoveryJob, UrlImport, UrlImportedJob, UrlImportRetrieved, UrlImportReview } from "./model";
import { jobDescriptionText } from "./text";

export const GREENHOUSE_URL_IMPORT_HOSTS = ["boards.greenhouse.io", "job-boards.greenhouse.io"] as const;
export const GREENHOUSE_API_HOST = "boards-api.greenhouse.io";
export const URL_IMPORT_PREVIEW_TTL_MS = 10 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 15000;

export type UrlImportErrorCode =
  | "UNSUPPORTED_URL" | "NOT_FOUND" | "UPSTREAM_ERROR" | "TIMEOUT"
  | "INVALID_RESPONSE" | "TOO_LARGE" | "PREVIEW_EXPIRED" | "DUPLICATE_IMPORT";

export class UrlImportError extends Error {
  constructor(readonly code: UrlImportErrorCode, message: string, readonly existingJobId?: string) {
    super(message);
    this.name = "UrlImportError";
  }
}

export function urlImportErrorStatus(error: UrlImportError): number {
  switch (error.code) {
    case "UNSUPPORTED_URL": return 400;
    case "NOT_FOUND": return 404;
    case "DUPLICATE_IMPORT": return 409;
    case "PREVIEW_EXPIRED": return 410;
    case "TOO_LARGE": return 413;
    case "TIMEOUT": return 504;
    default: return 502;
  }
}

const pasteFallback = "Paste the job description instead.";

export function parseGreenhouseJobUrl(input: string): { submittedUrl: string; boardToken: string; postingId: string } {
  const submittedUrl = input.trim();
  const unsupported = (reason: string) => new UrlImportError(
    "UNSUPPORTED_URL",
    `${reason} Supported: https://boards.greenhouse.io/<board>/jobs/<id> or https://job-boards.greenhouse.io/<board>/jobs/<id>. ${pasteFallback}`,
  );
  let url: URL;
  try {
    url = new URL(submittedUrl);
  } catch {
    throw unsupported("Enter a complete posting URL.");
  }
  if (url.protocol !== "https:") throw unsupported("The URL must use HTTPS.");
  if (url.username || url.password || url.port) throw unsupported("The URL must not include credentials or a port.");
  if (!(GREENHOUSE_URL_IMPORT_HOSTS as readonly string[]).includes(url.hostname.toLowerCase())) {
    throw unsupported("Only Greenhouse-hosted job board postings can be imported.");
  }
  const match = /^\/([^/]+)\/jobs\/(\d{1,20})\/?$/.exec(url.pathname);
  if (!match || !GREENHOUSE_BOARD_TOKEN_PATTERN.test(match[1]!)) {
    throw unsupported("The URL is not a single Greenhouse job posting.");
  }
  return { submittedUrl, boardToken: match[1]!, postingId: match[2]! };
}

export function greenhouseRetrievalUrl(boardToken: string, postingId: string): string {
  const url = new URL(`https://${GREENHOUSE_API_HOST}/v1/boards/${encodeURIComponent(boardToken)}/jobs/${encodeURIComponent(postingId)}`);
  url.searchParams.set("pay_transparency", "true");
  return url.toString();
}

const nullableString = z.string().nullable().optional();
const greenhouseJobPostSchema = z.object({
  id: z.number().int().positive(),
  title: z.string().trim().min(1),
  company_name: nullableString,
  location: z.object({ name: nullableString }).nullable().optional(),
  absolute_url: z.string().url().refine((value) => ["http:", "https:"].includes(new URL(value).protocol)),
  content: nullableString,
  requisition_id: nullableString,
  first_published: nullableString,
  updated_at: nullableString,
  application_deadline: nullableString,
  pay_input_ranges: z.array(z.object({
    min_cents: z.number().nullable().optional(),
    max_cents: z.number().nullable().optional(),
    currency_type: nullableString,
    title: nullableString,
    blurb: nullableString,
  })).nullable().optional(),
});

export type UrlImportPreview = Omit<UrlImport, "fieldOrigins">;

async function readCapped(response: Response): Promise<{ body: string; byteLength: number }> {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > URL_IMPORT_RAW_LIMIT_BYTES) {
    throw new UrlImportError("TOO_LARGE", `The posting response exceeds ${URL_IMPORT_RAW_LIMIT_BYTES / 1024} KiB. ${pasteFallback}`);
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  if (response.body) {
    const reader = response.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > URL_IMPORT_RAW_LIMIT_BYTES) {
        await reader.cancel();
        throw new UrlImportError("TOO_LARGE", `The posting response exceeds ${URL_IMPORT_RAW_LIMIT_BYTES / 1024} KiB. ${pasteFallback}`);
      }
      chunks.push(value);
    }
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { body: new TextDecoder("utf-8", { fatal: false }).decode(bytes), byteLength: total };
}

function date(value: string | null | undefined): string | undefined {
  return value && z.string().datetime({ offset: true }).safeParse(value).success ? value : undefined;
}

function text(value: string | null | undefined): string | undefined {
  return value?.trim() || undefined;
}

export function normalizeGreenhouseJobPost(raw: unknown, postingId: string): { retrieved: UrlImportRetrieved; reportedPostingUrl: string } {
  const parsed = greenhouseJobPostSchema.safeParse(raw);
  if (!parsed.success) {
    throw new UrlImportError("INVALID_RESPONSE", `Greenhouse returned an unexpected posting format. ${pasteFallback}`);
  }
  const job = parsed.data;
  if (String(job.id) !== postingId) {
    throw new UrlImportError("INVALID_RESPONSE", `Greenhouse returned a different posting than requested. ${pasteFallback}`);
  }
  const payRanges = (job.pay_input_ranges ?? []).map((range) => ({
    ...(text(range.title) ? { title: text(range.title) } : {}),
    ...(text(range.currency_type) ? { currency: text(range.currency_type) } : {}),
    ...(typeof range.min_cents === "number" ? { minCents: range.min_cents } : {}),
    ...(typeof range.max_cents === "number" ? { maxCents: range.max_cents } : {}),
    ...(text(range.blurb) ? { blurb: jobDescriptionText(range.blurb!) } : {}),
  }));
  const retrieved = UrlImportRetrievedSchema.parse({
    title: job.title.trim(),
    companyName: text(job.company_name),
    location: text(job.location?.name),
    description: job.content ? jobDescriptionText(job.content) || undefined : undefined,
    requisitionId: text(job.requisition_id),
    firstPublishedAt: date(job.first_published),
    updatedAt: date(job.updated_at),
    applicationDeadline: date(job.application_deadline),
    payRanges: payRanges.length ? payRanges : undefined,
  });
  return { retrieved, reportedPostingUrl: job.absolute_url };
}

export type UrlImportFetch = (url: string, init: RequestInit) => Promise<Response>;

// Development-only E2E seam: serves synthetic Greenhouse responses from a JSON file
// keyed by "<board>/<id>" so browser tests never reach the network.
export function e2eFixtureFetch(): UrlImportFetch | undefined {
  const file = process.env.RESUME_RATT_E2E_GREENHOUSE_FIXTURES;
  if (!file || process.env.NODE_ENV !== "development") return undefined;
  return async (url) => {
    const fixtures = JSON.parse(await readFile(file, "utf8")) as Record<string, { status: number; body: unknown }>;
    const match = /\/v1\/boards\/([^/]+)\/jobs\/(\d+)/.exec(new URL(url).pathname);
    const fixture = match ? fixtures[`${decodeURIComponent(match[1]!)}/${match[2]}`] : undefined;
    if (!fixture) return new Response("{}", { status: 404 });
    return new Response(JSON.stringify(fixture.body), { status: fixture.status, headers: { "content-type": "application/json" } });
  };
}

export async function retrieveGreenhousePosting(
  input: string,
  request: UrlImportFetch = fetch,
  now: () => Date = () => new Date(),
): Promise<UrlImportPreview> {
  const { submittedUrl, boardToken, postingId } = parseGreenhouseJobUrl(input);
  const retrievalUrl = greenhouseRetrievalUrl(boardToken, postingId);
  let response: Response;
  try {
    response = await request(retrievalUrl, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      cache: "no-store",
      redirect: "error",
    });
  } catch (error) {
    if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
      throw new UrlImportError("TIMEOUT", `Greenhouse did not respond in time. Try again later or ${pasteFallback.toLowerCase()}`);
    }
    throw new UrlImportError("UPSTREAM_ERROR", `Greenhouse could not be reached. ${pasteFallback}`);
  }
  if (response.status === 404) {
    throw new UrlImportError("NOT_FOUND", `Greenhouse reports no published posting at this address; it may be closed or the URL may be wrong. ${pasteFallback}`);
  }
  if (!response.ok) {
    throw new UrlImportError("UPSTREAM_ERROR", `Greenhouse request failed: HTTP ${response.status}. ${pasteFallback}`);
  }
  let payload: { body: string; byteLength: number };
  try {
    payload = await readCapped(response);
  } catch (error) {
    if (error instanceof UrlImportError) throw error;
    if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
      throw new UrlImportError("TIMEOUT", `Greenhouse did not respond in time. Try again later or ${pasteFallback.toLowerCase()}`);
    }
    throw new UrlImportError("UPSTREAM_ERROR", `The Greenhouse response could not be read. ${pasteFallback}`);
  }
  const { body, byteLength } = payload;
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    throw new UrlImportError("INVALID_RESPONSE", `Greenhouse returned malformed JSON. ${pasteFallback}`);
  }
  const { retrieved, reportedPostingUrl } = normalizeGreenhouseJobPost(json, postingId);
  return {
    provider: "greenhouse-job-board",
    boardToken,
    postingId,
    submittedUrl,
    retrievalUrl,
    reportedPostingUrl,
    retrievedAt: now().toISOString(),
    retrieved,
    raw: { mediaType: response.headers.get("content-type") ?? "application/json", byteLength, body },
  };
}

export function fieldOrigin(reviewed: string | undefined, retrieved: string | undefined) {
  if (!reviewed) return undefined;
  if (retrieved === undefined) return "user-provided" as const;
  return reviewed === retrieved ? "retrieved" as const : "edited" as const;
}

export function buildUrlImportedJob(preview: UrlImportPreview, review: Omit<UrlImportReview, "previewId">, id = `url:${randomUUID()}`, now = new Date()): UrlImportedJob {
  const title = review.title.trim();
  const companyName = review.companyName?.trim() || undefined;
  const location = review.location?.trim() || undefined;
  const description = review.description;
  const urlImport = UrlImportSchema.parse({
    ...preview,
    fieldOrigins: {
      title: fieldOrigin(title, preview.retrieved.title)!,
      ...(companyName ? { companyName: fieldOrigin(companyName, preview.retrieved.companyName) } : {}),
      ...(location ? { location: fieldOrigin(location, preview.retrieved.location) } : {}),
      description: fieldOrigin(description, preview.retrieved.description)!,
    },
  });
  return UrlImportedJobSchema.parse({
    sourceKind: "url",
    id,
    title,
    ...(companyName ? { companyName } : {}),
    ...(location ? { location } : {}),
    description,
    ...(preview.retrieved.firstPublishedAt ? { firstPublishedAt: preview.retrieved.firstPublishedAt } : {}),
    ...(preview.retrieved.updatedAt ? { updatedAt: preview.retrieved.updatedAt } : {}),
    ...(preview.retrieved.applicationDeadline ? { closingDate: preview.retrieved.applicationDeadline } : {}),
    urlImport,
    discoveredAt: now.toISOString(),
    lastSeenAt: preview.retrievedAt,
    status: "new",
  });
}

export type ProviderOverlap = { jobId: string; title: string; sourceId: string; status: string; reason: string };

export function findImportRelations(
  preview: Pick<UrlImport, "boardToken" | "postingId" | "submittedUrl" | "reportedPostingUrl">,
  jobs: DiscoveryJob[],
  boards: Array<{ sourceId: string; providerId: string; boardId: string }>,
): { existingImportId?: string; providerOverlaps: ProviderOverlap[] } {
  const existing = jobs.find((job) => job.sourceKind === "url" &&
    job.urlImport.boardToken.toLowerCase() === preview.boardToken.toLowerCase() &&
    job.urlImport.postingId === preview.postingId);
  const providerOverlaps: ProviderOverlap[] = [];
  for (const job of jobs) {
    if (job.sourceKind === "pasted" || job.sourceKind === "url") continue;
    const board = boards.find((item) => item.sourceId === job.sourceId && item.providerId === job.providerId)?.boardId;
    const reasons: string[] = [];
    if (job.providerId === "greenhouse" && job.sourceJobId === preview.postingId &&
        board?.toLowerCase() === preview.boardToken.toLowerCase()) {
      reasons.push("Same Greenhouse board and posting ID as a configured source");
    }
    if ([job.sourceUrl, job.applyUrl].some((url) => url === preview.reportedPostingUrl || url === preview.submittedUrl)) {
      reasons.push("Same posting URL");
    }
    if (reasons.length) {
      providerOverlaps.push({ jobId: job.id, title: job.title, sourceId: job.sourceId, status: job.status, reason: reasons.join("; ") });
    }
  }
  return { existingImportId: existing?.id, providerOverlaps };
}

type StoredPreview = { preview: UrlImportPreview; expiresAt: number };

export class UrlImportPreviewStore {
  private readonly previews = new Map<string, StoredPreview>();

  constructor(private readonly now: () => number = () => Date.now(), private readonly ttlMs = URL_IMPORT_PREVIEW_TTL_MS) {}

  create(preview: UrlImportPreview): { previewId: string; expiresAt: string } {
    this.prune();
    const previewId = randomUUID();
    const expiresAt = this.now() + this.ttlMs;
    this.previews.set(previewId, { preview, expiresAt });
    return { previewId, expiresAt: new Date(expiresAt).toISOString() };
  }

  get(previewId: string): UrlImportPreview {
    const stored = this.previews.get(previewId);
    if (!stored || stored.expiresAt <= this.now()) {
      this.previews.delete(previewId);
      throw new UrlImportError("PREVIEW_EXPIRED", "This preview has expired or is no longer available. Retrieve the posting again.");
    }
    return stored.preview;
  }

  discard(previewId: string): void {
    this.previews.delete(previewId);
  }

  private prune(): void {
    const now = this.now();
    for (const [id, stored] of this.previews) if (stored.expiresAt <= now) this.previews.delete(id);
  }
}

const globalPreviews = globalThis as typeof globalThis & { resumeRattUrlImportPreviews?: UrlImportPreviewStore };
export const urlImportPreviews = globalPreviews.resumeRattUrlImportPreviews ?? new UrlImportPreviewStore();
globalPreviews.resumeRattUrlImportPreviews = urlImportPreviews;
