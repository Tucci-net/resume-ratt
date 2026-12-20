import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GreenhouseAdapter } from "../lib/job-discovery/greenhouse";
import { LeverAdapter } from "../lib/job-discovery/lever";
import { ConfiguredJobSourceSchema } from "../lib/job-discovery/model";
import type { ConfiguredJobSource } from "../lib/job-discovery/model";
import { planProviderQueries } from "../lib/job-discovery/query-planner";
import { JsonJobRepository } from "../lib/job-discovery/repository";
import { JobDiscoveryService } from "../lib/job-discovery/service";
import { USAJobsAdapter } from "../lib/job-discovery/usajobs";
import { createDefaultSearchPreferences } from "../lib/search-preferences/model";

const source: ConfiguredJobSource = {
  id: "federal-it", companyName: "USAJOBS", providerId: "usajobs", boardId: "usajobs",
  careersUrl: "https://www.usajobs.gov/", enabled: true, priority: "normal", tags: [],
  search: { jobCategoryCode: "2210", locationName: "Portland, Oregon", resultsPerPage: 2 },
};
const credentials = () => ({ email: "test@example.invalid", key: "test-key" });
const timestamp = "2026-01-02T00:00:00.000Z";
const item = (id: string) => ({
  MatchedObjectId: id,
  MatchedObjectDescriptor: {
    PositionID: `ANN-${id}`, PositionTitle: "IT Specialist",
    PositionURI: `https://www.usajobs.gov/job/${id}`,
    ApplyURI: [`https://www.usajobs.gov/job/${id}?apply=1`],
    OrganizationName: "Department of Example",
    PositionLocationDisplay: "Portland, Oregon",
    PublicationStartDate: "2026-01-01T00:00:00Z",
    ApplicationCloseDate: "2026-02-01T00:00:00Z",
    PositionRemuneration: [{ MinimumRange: "80000", MaximumRange: "100000", RateIntervalCode: "PA" }],
    UserArea: { Details: { JobSummary: "Public service" } },
    ExtraField: "preserved",
  },
});
const page = (items: unknown[], total: number) => Response.json({
  SearchResult: { SearchResultCount: items.length, SearchResultCountAll: total, SearchResultItems: items },
});

const directories: string[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  for (const directory of directories.splice(0)) await rm(directory, { recursive: true, force: true });
});

describe("USAJOBS discovery", () => {
  it("expands only opted-in USAJOBS scopes and reports preferences not sent to providers", () => {
    const preferences = createDefaultSearchPreferences("synthetic");
    preferences.locationRules.preferredLocations = [
      { city: "Portland", region: "oregon" },
      { city: "Vancouver", region: "Washington", countryCode: "US" },
      { city: "Vancouver", region: "British Columbia", countryCode: "CA" },
    ];
    preferences.roleFamilyDecisions = [{ roleFamilyId: "systems", status: "approved", rationale: "Fixture", updatedAt: timestamp }];
    preferences.negativeKeywords = ["fixture keyword"];
    const board = { ...source, search: undefined };
    const sources = ConfiguredJobSourceSchema.array().parse([
      { ...source, expandPreferredLocations: true },
      { ...source, id: "opted-out" },
      { ...source, id: "no-location", expandPreferredLocations: true, search: { jobCategoryCode: "1550" } },
      { ...board, id: "greenhouse", providerId: "greenhouse" },
      { ...board, id: "lever", providerId: "lever" },
      { ...source, id: "disabled", enabled: false },
    ]);
    const planned = planProviderQueries(sources, preferences);
    const [optedIn, unchanged, unbounded, greenhouse, lever] = planned;
    expect(optedIn?.retrieval.search).toEqual({ ...source.search, locationName: "Portland, Oregon;Vancouver, Washington" });
    expect(optedIn?.summary).toMatchObject({
      addedLocations: ["Vancouver, Washington"],
      unapplied: expect.arrayContaining([
        "Role-family decisions (not federal occupational series)", "Negative keywords",
        expect.stringContaining("Some preferred locations"),
      ]),
    });
    expect(unchanged?.retrieval.search).toEqual(source.search);
    expect(unchanged?.summary.unapplied).toContain("Preferred locations (expansion is not enabled for this source)");
    expect(unbounded?.retrieval.search).toEqual({ jobCategoryCode: "1550" });
    expect(unbounded?.summary.unapplied).toContain("Preferred locations (expansion requires a configured LocationName)");
    expect(greenhouse?.retrieval).toBe(sources[3]);
    expect(lever?.retrieval).toBe(sources[4]);
    for (const result of [greenhouse, lever]) {
      expect(result?.summary).toMatchObject({
        addedLocations: [], unapplied: expect.arrayContaining(["Preferred locations (not supported for board refresh)"]),
      });
    }
    expect(planned.map(({ summary }) => summary.sourceId)).not.toContain("disabled");
  });

  it("reads API credentials from the server environment", async () => {
    vi.stubEnv("USAJOBS_USER_AGENT", "user@example.invalid");
    vi.stubEnv("USAJOBS_API_KEY", "environment-test-key");
    const request: typeof fetch = async (_input, init) => {
      expect(init?.headers).toMatchObject({
        "User-Agent": "user@example.invalid", "Authorization-Key": "environment-test-key",
      });
      return page([], 0);
    };
    expect(await new USAJobsAdapter(request).fetchJobs(source)).toEqual([]);
  });

  it("requests every page, deduplicates control numbers and preserves source evidence", async () => {
    const calls: { url: URL; init?: RequestInit }[] = [];
    const request: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      calls.push({ url, init });
      return url.searchParams.get("Page") === "1" ? page([item("1"), item("2")], 3) : page([item("1")], 3);
    };
    const adapter = new USAJobsAdapter(request, () => new Date(timestamp), credentials);
    const jobs = await adapter.fetchJobs(source);
    expect(jobs).toHaveLength(2);
    expect(calls.map(({ url }) => url.searchParams.get("Page"))).toEqual(["1", "2"]);
    expect(calls[0]!.url.searchParams.get("JobCategoryCode")).toBe("2210");
    expect(calls[0]!.url.searchParams.get("LocationName")).toBe("Portland, Oregon");
    expect(calls[0]!.init?.headers).toMatchObject({ "User-Agent": credentials().email, "Authorization-Key": credentials().key });
    expect(adapter.normalizeJob(jobs[0]!, source)).toMatchObject({
      id: "federal-it:1", sourceJobId: "1", requisitionId: "ANN-1",
      companyName: "Department of Example", title: "IT Specialist", location: "Portland, Oregon",
      sourceUrl: "https://www.usajobs.gov/job/1", applyUrl: "https://www.usajobs.gov/job/1?apply=1",
      closingDate: "2026-02-01T00:00:00.000Z",
      compensation: { minimum: 80000, maximum: 100000, interval: "year" },
      description: "Public service", rawSource: { search: source.search, item: item("1") },
    });
    expect(adapter.normalizeJob(jobs[0]!, source).compensation?.currency).toBeUndefined();
  });

  it("accepts missing optional fields without inventing details", async () => {
    const minimal = { MatchedObjectId: "3", MatchedObjectDescriptor: {
      PositionTitle: "Analyst", PositionURI: "https://www.usajobs.gov/job/3", OrganizationName: "Agency",
    } };
    const adapter = new USAJobsAdapter(async () => page([minimal], 1), () => new Date(timestamp), credentials);
    const normalized = adapter.normalizeJob((await adapter.fetchJobs(source))[0]!, source);
    expect(normalized).toMatchObject({ sourceJobId: "3", applyUrl: minimal.MatchedObjectDescriptor.PositionURI });
    expect(normalized.location).toBeUndefined();
    expect(normalized.compensation).toBeUndefined();
    expect(normalized.closingDate).toBeUndefined();
    expect(normalized.requisitionId).toBeUndefined();
  });

  it("preserves and normalizes both array and string major duties", async () => {
    const first = item("1");
    const arrayDuties = { ...first, MatchedObjectDescriptor: {
      ...first.MatchedObjectDescriptor, UserArea: { Details: { MajorDuties: ["First duty", "Second duty"] } },
    } };
    const stringDuties = { ...first, MatchedObjectDescriptor: {
      ...first.MatchedObjectDescriptor, UserArea: { Details: { MajorDuties: "A duty" } },
    } };
    const adapter = new USAJobsAdapter(async () => page([arrayDuties, stringDuties], 2), () => new Date(timestamp), credentials);
    const jobs = await adapter.fetchJobs(source);
    expect(adapter.normalizeJob(jobs[0]!, source)).toMatchObject({
      description: "First duty\n\nSecond duty", rawSource: { item: arrayDuties },
    });
    expect(adapter.normalizeJob(stringDuties, source).description).toBe("A duty");
  });

  it("rejects missing credentials, invalid configuration, malformed responses, and incomplete pages", async () => {
    let called = false;
    const request: typeof fetch = async () => { called = true; return page([], 0); };
    await expect(new USAJobsAdapter(request, undefined, () => ({})).fetchJobs(source)).rejects.toThrow("credentials");
    expect(called).toBe(false);
    await expect(new USAJobsAdapter(request, undefined, credentials).fetchJobs({ ...source, search: {} })).rejects.toThrow("search filter");
    const malformed = new USAJobsAdapter(async () => Response.json({ SearchResult: {} }), undefined, credentials);
    await expect(malformed.fetchJobs(source)).rejects.toThrow("incomplete or invalid");
    const incomplete = new USAJobsAdapter(async () => page([item("1")], 3), undefined, credentials);
    await expect(incomplete.fetchJobs(source)).rejects.toThrow("incomplete results");
    const changing = new USAJobsAdapter(async (input) =>
      new URL(String(input)).searchParams.get("Page") === "1" ? page([item("1"), item("2")], 3) : page([item("3")], 4),
    undefined, credentials);
    await expect(changing.fetchJobs(source)).rejects.toThrow("pagination changed");
    const failed = new USAJobsAdapter(async () => new Response("", { status: 503 }), undefined, credentials);
    await expect(failed.fetchJobs(source)).rejects.toThrow("HTTP 503");
  });

  it("preserves jobs and user decisions on failed or changed searches and reload", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "resume-ratt-usajobs-"));
    directories.push(directory);
    const file = path.join(directory, "jobs.json");
    const repo = new JsonJobRepository(file);
    let response: Response = page([item("1")], 1);
    const requested: URL[] = [];
    const adapter = new USAJobsAdapter(async (input) => {
      requested.push(new URL(String(input)));
      return response.clone();
    }, () => new Date(timestamp), credentials);
    const service = new JobDiscoveryService(repo, { greenhouse: new GreenhouseAdapter(), lever: new LeverAdapter() }, () => new Date(timestamp), adapter);
    await service.refresh([source]);
    await repo.setPull("federal-it:1", 5, "Public service");
    await repo.setStatus("federal-it:1", "saved");
    const preferences = createDefaultSearchPreferences("synthetic");
    preferences.locationRules.preferredLocations = [{ city: "Vancouver", region: "Washington" }];
    const expanded = {
      ...source, expandPreferredLocations: true, search: { ...source.search, jobCategoryCode: "2210;1550" },
    };
    const planned = planProviderQueries([expanded], preferences).map(({ retrieval }) => retrieval);
    await service.refresh(planned);
    expect(Object.fromEntries(requested[1]!.searchParams)).toEqual({
      LocationName: "Portland, Oregon;Vancouver, Washington", JobCategoryCode: "2210;1550",
      ResultsPerPage: "2", Page: "1", Fields: "Full",
    });
    expect((await repo.list()).map(({ id }) => id)).toEqual(["federal-it:1"]);
    expect(await repo.get("federal-it:1")).toMatchObject({
      status: "saved", pull: 5, rawSource: { search: planned[0]!.search, item: item("1") },
    });
    response = new Response("", { status: 503 });
    await service.refresh(planned);
    expect((await repo.sourceStates())[0]?.error).toContain("HTTP 503");
    expect(await repo.get("federal-it:1")).toMatchObject({
      status: "saved", pull: 5, rawSource: { search: planned[0]!.search },
    });
    response = page([], 0);
    await service.refresh([{ ...source, search: { keyword: "different" } }]);
    expect(await new JsonJobRepository(file).get("federal-it:1")).toMatchObject({
      status: "saved", pull: 5, pull_reason: "Public service", rawSource: { item: item("1") },
    });
  });
});
