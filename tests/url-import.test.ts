import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { groupOpportunities } from "../lib/job-discovery/deduplication";
import { DiscoveryJobSchema, URL_IMPORT_RAW_LIMIT_BYTES, UrlImportedJobSchema } from "../lib/job-discovery/model";
import { JsonJobRepository } from "../lib/job-discovery/repository";
import {
  buildUrlImportedJob,
  findImportRelations,
  parseGreenhouseJobUrl,
  retrieveGreenhousePosting,
  UrlImportError,
  UrlImportPreviewStore,
} from "../lib/job-discovery/url-import";
import type { UrlImportFetch, UrlImportPreview } from "../lib/job-discovery/url-import";
import { assessJobFreshness } from "../lib/job-discovery/verification";
import type { ConfiguredJobSource, NormalizedJob } from "../lib/job-discovery/model";

const directories: string[] = [];
afterEach(async () => {
  for (const directory of directories.splice(0)) await rm(directory, { recursive: true, force: true });
});
async function repository() {
  const directory = await mkdtemp(path.join(os.tmpdir(), "resume-ratt-url-import-"));
  directories.push(directory);
  const file = path.join(directory, "jobs.json");
  return { file, repo: new JsonJobRepository(file) };
}

// Synthetic Greenhouse job-board API payload; not a real employer or posting.
const posting = {
  id: 4242,
  title: " Systems Engineer ",
  company_name: "Synthetic Org",
  location: { name: "Portland, OR" },
  absolute_url: "https://careers.synthetic.example/jobs?gh_jid=4242",
  content: "&lt;p&gt;Build &amp;amp; run systems.&lt;/p&gt;",
  requisition_id: "SYN-7",
  first_published: "2026-03-01T12:00:00-08:00",
  updated_at: "not a date",
  application_deadline: null,
  pay_input_ranges: [{ min_cents: 9000000, max_cents: 12000000, currency_type: "USD", title: "Oregon", blurb: "&lt;b&gt;Base&lt;/b&gt;" }],
};
const submitted = "https://job-boards.greenhouse.io/synthetic/jobs/4242?utm_source=x#apply";
const retrievalUrl = "https://boards-api.greenhouse.io/v1/boards/synthetic/jobs/4242?pay_transparency=true";
const fixedNow = () => new Date("2026-03-05T10:00:00.000Z");

function respond(body: unknown, init: ResponseInit = {}): UrlImportFetch {
  return async () => new Response(typeof body === "string" ? body : JSON.stringify(body), {
    status: 200, headers: { "content-type": "application/json" }, ...init,
  });
}

async function failure(promise: Promise<unknown>): Promise<UrlImportError> {
  const error = await promise.then(() => undefined, (value: unknown) => value);
  expect(error).toBeInstanceOf(UrlImportError);
  return error as UrlImportError;
}

const reviewed = (preview: UrlImportPreview) => ({
  title: preview.retrieved.title,
  companyName: preview.retrieved.companyName,
  location: preview.retrieved.location,
  description: preview.retrieved.description ?? "",
});

describe("Greenhouse URL parsing", () => {
  it("accepts only single postings on the two hosted board domains", () => {
    expect(parseGreenhouseJobUrl(`  ${submitted} `)).toEqual({ submittedUrl: submitted, boardToken: "synthetic", postingId: "4242" });
    expect(parseGreenhouseJobUrl("https://boards.greenhouse.io/synthetic/jobs/4242/").postingId).toBe("4242");
    for (const value of [
      "http://boards.greenhouse.io/synthetic/jobs/4242",
      "https://boards-api.greenhouse.io/v1/boards/synthetic/jobs/4242",
      "https://evil.example/synthetic/jobs/4242",
      "https://boards.greenhouse.io.evil.example/synthetic/jobs/4242",
      "https://user:pass@boards.greenhouse.io/synthetic/jobs/4242",
      "https://boards.greenhouse.io:8443/synthetic/jobs/4242",
      "https://boards.greenhouse.io/synthetic",
      "https://boards.greenhouse.io/synthetic/jobs/abc",
      "https://boards.greenhouse.io/../synthetic/jobs/4242/extra",
      "https://careers.synthetic.example/jobs?gh_jid=4242",
      "not a url",
    ]) {
      expect(() => parseGreenhouseJobUrl(value), value).toThrow(UrlImportError);
    }
  });
});

describe("Greenhouse URL retrieval", () => {
  it("requests only the fixed API URL and preserves all three URLs and raw evidence", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const request: UrlImportFetch = async (url, init) => {
      calls.push({ url, init });
      return respond(posting)(url, init);
    };
    const preview = await retrieveGreenhousePosting(submitted, request, fixedNow);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(retrievalUrl);
    expect(calls[0]!.init).toMatchObject({ redirect: "error", cache: "no-store" });
    expect(preview).toMatchObject({
      provider: "greenhouse-job-board", boardToken: "synthetic", postingId: "4242",
      submittedUrl: submitted, retrievalUrl, reportedPostingUrl: posting.absolute_url,
      retrievedAt: "2026-03-05T10:00:00.000Z",
    });
    expect(preview.retrieved).toEqual({
      title: "Systems Engineer",
      companyName: "Synthetic Org",
      location: "Portland, OR",
      description: "Build & run systems.",
      requisitionId: "SYN-7",
      firstPublishedAt: "2026-03-01T12:00:00-08:00",
      payRanges: [{ title: "Oregon", currency: "USD", minCents: 9000000, maxCents: 12000000, blurb: "Base" }],
    });
    expect(JSON.parse(preview.raw.body)).toEqual(posting);
    expect(preview.raw.byteLength).toBe(Buffer.byteLength(JSON.stringify(posting)));
  });

  it("keeps unknown values unknown and never derives an employer from the board token", async () => {
    const preview = await retrieveGreenhousePosting(submitted, respond({
      id: 4242, title: "Engineer", absolute_url: "https://job-boards.greenhouse.io/synthetic/jobs/4242",
      company_name: null, location: null, content: null,
    }), fixedNow);
    expect(preview.retrieved).toEqual({ title: "Engineer" });
  });

  it("maps upstream failures to explicit errors with the paste fallback", async () => {
    const cases: Array<[UrlImportFetch, string]> = [
      [respond({}, { status: 404 }), "NOT_FOUND"],
      [respond({}, { status: 503 }), "UPSTREAM_ERROR"],
      [async () => { throw Object.assign(new Error("timed out"), { name: "TimeoutError" }); }, "TIMEOUT"],
      [async () => { throw new TypeError("fetch failed"); }, "UPSTREAM_ERROR"],
      [respond("{not json"), "INVALID_RESPONSE"],
      [respond({ id: 4242 }), "INVALID_RESPONSE"],
      [respond({ ...posting, id: 9999 }), "INVALID_RESPONSE"],
      [respond({ ...posting, absolute_url: "javascript:alert(1)" }), "INVALID_RESPONSE"],
      [respond("x".repeat(URL_IMPORT_RAW_LIMIT_BYTES + 1)), "TOO_LARGE"],
      [respond("{}", { headers: { "content-length": String(URL_IMPORT_RAW_LIMIT_BYTES + 1) } }), "TOO_LARGE"],
    ];
    for (const [request, code] of cases) {
      const error = await failure(retrieveGreenhousePosting(submitted, request, fixedNow));
      expect(error.code).toBe(code);
      expect(error.message).toContain("aste the job description");
    }
    let called = false;
    const unsupported = await failure(retrieveGreenhousePosting("https://example.com/jobs/1", async () => { called = true; return new Response(); }));
    expect(unsupported.code).toBe("UNSUPPORTED_URL");
    expect(called).toBe(false);
  });
});

describe("URL import review and storage", () => {
  it("records field origins, keeps retrieved evidence separate, and never infers compensation", async () => {
    const preview = await retrieveGreenhousePosting(submitted, respond(posting), fixedNow);
    const unchanged = buildUrlImportedJob(preview, reviewed(preview));
    expect(unchanged.urlImport.fieldOrigins).toEqual({ title: "retrieved", companyName: "retrieved", location: "retrieved", description: "retrieved" });
    expect(unchanged).toMatchObject({ sourceKind: "url", status: "new", lastSeenAt: preview.retrievedAt, firstPublishedAt: posting.first_published });
    expect(unchanged.id).toMatch(/^url:[0-9a-f-]{36}$/);
    for (const key of ["compensation", "requisitionId", "requisitionEvidence", "employerId", "sourceUrl", "applyUrl", "providerId", "sourceId", "updatedAt", "closingDate"]) {
      expect(unchanged).not.toHaveProperty(key);
    }
    const edited = buildUrlImportedJob(preview, { title: "Platform Engineer", companyName: "", location: "Portland, OR", description: "My trimmed copy" });
    expect(edited.urlImport.fieldOrigins).toEqual({ title: "edited", location: "retrieved", description: "edited" });
    expect(edited).not.toHaveProperty("companyName");
    expect(edited.urlImport.retrieved.title).toBe("Systems Engineer");
    expect(edited.urlImport.retrieved.description).toBe("Build & run systems.");

    const sparse = await retrieveGreenhousePosting(submitted, respond({ id: 4242, title: "Engineer", absolute_url: posting.absolute_url }), fixedNow);
    const supplied = buildUrlImportedJob(sparse, { title: "Engineer", companyName: "Typed Org", description: "Typed description" });
    expect(supplied.urlImport.fieldOrigins).toEqual({ title: "retrieved", companyName: "user-provided", description: "user-provided" });
    expect(() => buildUrlImportedJob(sparse, { title: "Engineer", description: " " })).toThrow();
  });

  it("expires previews after the configured window", () => {
    let now = 0;
    const store = new UrlImportPreviewStore(() => now, 10 * 60 * 1000);
    const { previewId, expiresAt } = store.create({} as UrlImportPreview);
    expect(expiresAt).toBe(new Date(600000).toISOString());
    now = 599999;
    expect(store.get(previewId)).toBeDefined();
    now = 600000;
    expect(() => store.get(previewId)).toThrow(expect.objectContaining({ code: "PREVIEW_EXPIRED" }));
    const second = store.create({} as UrlImportPreview);
    store.discard(second.previewId);
    expect(() => store.get(second.previewId)).toThrow(UrlImportError);
  });

  it("persists imports, rejects repeats, and leaves provider jobs and refreshes independent", async () => {
    const { file, repo } = await repository();
    const source: ConfiguredJobSource = {
      id: "syn-board", companyName: "Synthetic Org", providerId: "greenhouse", boardId: "Synthetic",
      careersUrl: "https://example.com/careers", enabled: true, priority: "normal", tags: [],
    };
    const providerJob: NormalizedJob = {
      id: "syn-board:4242", companyName: "Synthetic Org", title: "Systems Engineer",
      providerId: "greenhouse", sourceId: "syn-board", sourceJobId: "4242",
      sourceUrl: "https://boards.greenhouse.io/other/jobs/1", applyUrl: "https://boards.greenhouse.io/other/jobs/1",
      discoveredAt: "2026-03-01T00:00:00Z", lastSeenAt: "2026-03-01T00:00:00Z", status: "saved",
    };
    await repo.successfulRefresh(source, [providerJob], "2026-03-01T00:00:00Z");
    const providerBefore = await repo.get(providerJob.id);
    const preview = await retrieveGreenhousePosting(submitted, respond(posting), fixedNow);
    expect(await repo.list()).toHaveLength(1);

    const relations = findImportRelations(preview, await repo.list(), await repo.sourceStates());
    expect(relations.existingImportId).toBeUndefined();
    expect(relations.providerOverlaps).toEqual([expect.objectContaining({ jobId: providerJob.id, status: "saved" })]);

    const saved = await repo.createUrlImported(buildUrlImportedJob(preview, reviewed(preview)));
    const reopened = new JsonJobRepository(file);
    expect(await reopened.get(saved.id)).toEqual(saved);
    expect(DiscoveryJobSchema.parse(saved)).toEqual(saved);
    expect(await reopened.get(providerJob.id)).toEqual(providerBefore);
    expect(assessJobFreshness(saved)).toEqual({ source: "UNKNOWN", review: "RECHECK" });
    expect(groupOpportunities(await reopened.list())).toHaveLength(2);

    expect(findImportRelations(preview, await reopened.list(), []).existingImportId).toBe(saved.id);
    const repeatPreview = await retrieveGreenhousePosting("https://boards.greenhouse.io/SYNTHETIC/jobs/4242", respond(posting), fixedNow);
    const repeat = await failure(reopened.createUrlImported(buildUrlImportedJob(repeatPreview, reviewed(repeatPreview))));
    expect(repeat).toMatchObject({ code: "DUPLICATE_IMPORT", existingJobId: saved.id });

    await reopened.successfulRefresh(source, [], "2026-03-06T00:00:00Z");
    expect(await reopened.get(saved.id)).toEqual(saved);
    await expect(reopened.successfulRefresh(source, [{ ...providerJob, id: saved.id }], "2026-03-07T00:00:00Z")).rejects.toThrow("conflicts");
    await expect(reopened.upsert({ ...providerJob, id: saved.id })).rejects.toThrow();
    await reopened.setStatus(saved.id, "saved");
    const statusChanged = await reopened.get(saved.id);
    expect(statusChanged?.status).toBe("saved");
    expect(statusChanged?.sourceKind === "url" && statusChanged.urlImport).toEqual(saved.urlImport);
    const disk = JSON.parse(await readFile(file, "utf8")) as { jobs: unknown[] };
    expect(disk.jobs).toHaveLength(2);
  });

  it("rejects stored URL imports with provider identity or tampered retrieval hosts", async () => {
    const preview = await retrieveGreenhousePosting(submitted, respond(posting), fixedNow);
    const job = buildUrlImportedJob(preview, reviewed(preview));
    expect(UrlImportedJobSchema.safeParse({ ...job, providerId: "greenhouse" }).success).toBe(false);
    expect(UrlImportedJobSchema.safeParse({ ...job, userProvidedUrl: { url: "https://x.example", verification: "UNVERIFIED" } }).success).toBe(false);
    expect(UrlImportedJobSchema.safeParse({ ...job, urlImport: { ...job.urlImport, retrievalUrl: "https://evil.example/v1/boards/x/jobs/1" } }).success).toBe(false);
    expect(UrlImportedJobSchema.safeParse({ ...job, urlImport: { ...job.urlImport, raw: { ...job.urlImport.raw, byteLength: URL_IMPORT_RAW_LIMIT_BYTES + 1 } } }).success).toBe(false);
  });
});
