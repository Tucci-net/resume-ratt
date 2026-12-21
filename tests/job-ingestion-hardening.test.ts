import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { GreenhouseAdapter } from "../lib/job-discovery/greenhouse";
import { LeverAdapter } from "../lib/job-discovery/lever";
import { JsonJobRepository } from "../lib/job-discovery/repository";
import { JobDiscoveryService } from "../lib/job-discovery/service";
import { buildUrlImportedJob, retrieveGreenhousePosting } from "../lib/job-discovery/url-import";
import type { UrlImportFetch } from "../lib/job-discovery/url-import";
import { assessJobFreshness } from "../lib/job-discovery/verification";
import type { ConfiguredJobSource, NormalizedJob } from "../lib/job-discovery/model";

// Synthetic sources and postings only; none of these identify a real employer.
const directories: string[] = [];
afterEach(async () => {
  for (const directory of directories.splice(0)) await rm(directory, { recursive: true, force: true });
});
async function repository() {
  const directory = await mkdtemp(path.join(os.tmpdir(), "resume-ratt-hardening-"));
  directories.push(directory);
  const file = path.join(directory, "jobs.json");
  return { file, repo: new JsonJobRepository(file) };
}

const source: ConfiguredJobSource = {
  id: "syn-gh", companyName: "Synthetic", providerId: "greenhouse", boardId: "synthetic",
  careersUrl: "https://example.com/careers", enabled: true, priority: "normal", tags: [],
};
const leverSource: ConfiguredJobSource = { ...source, id: "syn-lever", providerId: "lever" };
const seen = "2026-04-01T00:00:00.000Z";
const later = "2026-04-02T00:00:00.000Z";
const ghRaw = (id: number, extra: Record<string, unknown> = {}) => ({
  id, title: `Engineer ${id}`, absolute_url: `https://example.com/jobs/${id}`, location: { name: "Portland, OR" }, ...extra,
});
const stored = (id: number): NormalizedJob => ({
  id: `syn-gh:${id}`, companyName: "Synthetic", title: `Engineer ${id}`, providerId: "greenhouse",
  sourceId: "syn-gh", sourceJobId: String(id), sourceUrl: `https://example.com/jobs/${id}`,
  applyUrl: `https://example.com/jobs/${id}`, discoveredAt: seen, lastSeenAt: seen, status: "new",
});
function greenhouseService(repo: JsonJobRepository, jobs: unknown[]) {
  return new JobDiscoveryService(repo, {
    greenhouse: new GreenhouseAdapter(async () => Response.json({ jobs, meta: { total: jobs.length } }), () => new Date(later)),
    lever: new LeverAdapter(),
  }, () => new Date(later));
}

describe("2D closing-date freshness", () => {
  const job = stored(1);
  const now = new Date("2026-04-05T00:00:00Z");
  const openCheck = (recordedAt: string) => ({
    id: "00000000-0000-4000-8000-000000000001", jobId: job.id, recordedAt,
    observation: "ACTIVE_APPLICATION_PATH" as const, checkedUrl: job.sourceUrl,
  });

  it("asks for a recheck after a source closing date without changing status", () => {
    const recent = { ...job, lastSeenAt: "2026-04-04T00:00:00Z" };
    expect(assessJobFreshness({ ...recent, closingDate: "2026-04-10T00:00:00Z" }, now)).toEqual({ source: "RECENT", review: "RECENT_SOURCE" });
    const passed = { ...recent, closingDate: "2026-04-03T00:00:00Z" };
    expect(assessJobFreshness(passed, now)).toEqual({ source: "RECENT", review: "RECHECK", closingPassed: true });
    expect(passed.status).toBe("new");
  });

  it("keeps a manual open check current only when it was recorded after the closing date", () => {
    const passed = { ...job, lastSeenAt: "2026-04-04T00:00:00Z", closingDate: "2026-04-03T00:00:00Z" };
    expect(assessJobFreshness({ ...passed, verificationHistory: [openCheck("2026-04-02T00:00:00Z")] }, now).review).toBe("RECHECK");
    expect(assessJobFreshness({ ...passed, verificationHistory: [openCheck("2026-04-04T00:00:00Z")] }, now)).toEqual({ source: "RECENT", review: "CURRENT_MANUAL", closingPassed: true });
    expect(assessJobFreshness({ ...passed, status: "possibly-closed" }, now).review).toBe("CONFLICT");
  });
});

describe("2D blank-field normalization", () => {
  it("treats whitespace-only locations as unknown and normalizes Lever currency", () => {
    const greenhouse = new GreenhouseAdapter(fetch, () => new Date(seen));
    expect(greenhouse.normalizeJob(ghRaw(1, { location: { name: "   " } }), source).location).toBeUndefined();
    expect(greenhouse.normalizeJob(ghRaw(1, { location: { name: " Portland, OR " } }), source).location).toBe("Portland, OR");
    const lever = new LeverAdapter(fetch, () => new Date(seen));
    const base = { id: "a", text: "Engineer", hostedUrl: "https://example.com/a", applyUrl: "https://example.com/a/apply" };
    const normalized = lever.normalizeJob({ ...base, categories: { location: "  " },
      salaryRange: { currency: " usd ", interval: " per-year-salary ", min: 100000, max: null } }, leverSource);
    expect(normalized.location).toBeUndefined();
    expect(normalized.compensation).toEqual({ currency: "USD", interval: "per-year-salary", minimum: 100000, maximum: undefined });
    expect(lever.normalizeJob({ ...base, salaryRange: { currency: "  ", interval: "per-year-salary", min: 1 } }, leverSource).compensation).toBeUndefined();
  });
});

describe("2D refresh hardening", () => {
  it("skips a malformed record, keeps its stored copy open, and reports it on the source", async () => {
    const { repo } = await repository();
    await repo.successfulRefresh(source, [stored(1), stored(2), stored(3)], seen);
    await repo.setStatus("syn-gh:2", "saved");
    await repo.setPull("syn-gh:2", 4, "Synthetic reason");
    const before = await repo.get("syn-gh:2");

    await greenhouseService(repo, [ghRaw(1), ghRaw(2, { absolute_url: "not a url", title: "" })]).refresh([source]);

    expect(await repo.get("syn-gh:1")).toMatchObject({ status: "new", lastSeenAt: later });
    expect(await repo.get("syn-gh:2")).toEqual(before);
    expect((await repo.get("syn-gh:3"))?.status).toBe("possibly-closed");
    const [state] = await repo.sourceStates();
    expect(state).toMatchObject({ lastSuccessfulAt: later });
    expect(state).not.toHaveProperty("error");
    expect(state?.rejectedRecords).toEqual([{ sourceJobId: "2", reason: "Invalid or missing fields: title, absolute_url" }]);
    expect(JSON.stringify(state)).not.toContain("not a url");

    await greenhouseService(repo, [ghRaw(1), ghRaw(2), ghRaw(3)]).refresh([source]);
    expect((await repo.sourceStates())[0]?.rejectedRecords).toBeUndefined();
    expect(await repo.get("syn-gh:2")).toMatchObject({ status: "saved", pull: 4 });
  });

  it("still fails the whole refresh when a record has no usable identity", async () => {
    const { repo } = await repository();
    await repo.successfulRefresh(source, [stored(1)], seen);
    await greenhouseService(repo, [{ title: "No ID", absolute_url: "https://example.com/x" }]).refresh([source]);
    expect((await repo.get("syn-gh:1"))?.status).toBe("new");
    expect((await repo.sourceStates())[0]).toMatchObject({ lastSuccessfulAt: seen, error: expect.any(String) });
  });

  it("does not close tracked jobs when a board returns zero jobs, but accepts an empty board with nothing open", async () => {
    const { repo } = await repository();
    await repo.successfulRefresh(source, [stored(1)], seen);
    await greenhouseService(repo, []).refresh([source]);
    expect((await repo.get("syn-gh:1"))?.status).toBe("new");
    expect((await repo.sourceStates())[0]).toMatchObject({ lastSuccessfulAt: seen, error: expect.stringContaining("not marked closed") });
    expect((await repo.get("syn-gh:1"))?.appearanceCoverageGaps).toEqual([{ startedAt: later }]);

    const { repo: empty } = await repository();
    await greenhouseService(empty, []).refresh([source]);
    expect((await empty.sourceStates())[0]).toMatchObject({ lastSuccessfulAt: later });
    expect((await empty.sourceStates())[0]).not.toHaveProperty("error");
  });

  it("leaves pasted jobs and URL-import provenance untouched by hardened refreshes", async () => {
    const { repo } = await repository();
    await repo.successfulRefresh(source, [stored(1)], seen);
    const pasted = await repo.createPasted({ title: "Pasted", description: "Pasted text", userProvidedUrl: "https://example.com/p" });
    const respond: UrlImportFetch = async () => Response.json({
      id: 77, title: "Imported", company_name: "Synthetic", location: { name: "Portland, OR" },
      absolute_url: "https://example.com/jobs/77", content: "Imported text",
    });
    const preview = await retrieveGreenhousePosting("https://boards.greenhouse.io/synthetic/jobs/77", respond, () => new Date(seen));
    const imported = await repo.createUrlImported(buildUrlImportedJob(preview, {
      title: preview.retrieved.title, companyName: preview.retrieved.companyName,
      location: preview.retrieved.location, description: preview.retrieved.description ?? "",
    }));

    await greenhouseService(repo, []).refresh([source]);
    await greenhouseService(repo, [ghRaw(1), ghRaw(77, { title: "" })]).refresh([source]);

    expect(await repo.get(pasted.id)).toEqual(pasted);
    expect(await repo.get(imported.id)).toEqual(imported);
  });

  it("reads legacy source states that predate rejected-record reporting", async () => {
    const { file, repo } = await repository();
    await writeFile(file, JSON.stringify({ schemaVersion: 1, jobs: [stored(1)],
      sources: [{ sourceId: "syn-gh", providerId: "greenhouse", boardId: "synthetic", lastAttemptAt: seen, lastSuccessfulAt: seen }] }));
    expect((await repo.sourceStates())[0]).not.toHaveProperty("rejectedRecords");
    expect(await repo.get("syn-gh:1")).toEqual(stored(1));
  });
});
