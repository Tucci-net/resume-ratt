import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { GreenhouseAdapter } from "../lib/job-discovery/greenhouse";
import { LeverAdapter } from "../lib/job-discovery/lever";
import { JsonJobRepository } from "../lib/job-discovery/repository";
import { JobDiscoveryService } from "../lib/job-discovery/service";
import { matchJob } from "../lib/job-discovery/matching";
import { SearchProfileSchema } from "../lib/search-intelligence/model";
import type { ConfiguredJobSource, NormalizedJob } from "../lib/job-discovery/model";

const directories: string[] = [];
afterEach(async () => {
  for (const directory of directories.splice(0)) {
    await rm(directory, { recursive: true, force: true });
  }
});
const source: ConfiguredJobSource = {
  id: "sample", companyName: "Sample", providerId: "greenhouse",
  boardId: "sample", careersUrl: "https://example.com/careers",
  enabled: true, priority: "normal", tags: [],
};
const leverSource: ConfiguredJobSource = { ...source, id: "lever-source", providerId: "lever" };
const timestamp = "2026-01-02T00:00:00.000Z";
const job: NormalizedJob = {
  id: "sample:1", companyName: "Sample", title: "Accountant",
  location: "Portland, Oregon", description: "Budget analysis and forecasting",
  providerId: "greenhouse", sourceId: "sample", sourceJobId: "1",
  sourceUrl: "https://example.com/jobs/1", applyUrl: "https://example.com/jobs/1",
  discoveredAt: timestamp, lastSeenAt: timestamp, status: "new",
};

async function repository() {
  const directory = await mkdtemp(path.join(os.tmpdir(), "resume-ratt-jobs-"));
  directories.push(directory);
  return new JsonJobRepository(path.join(directory, "jobs.json"));
}

describe("job discovery", () => {
  it("normalizes Lever jobs and fetches every page", async () => {
    const calls: string[] = [];
    const adapter = new LeverAdapter(async (input) => {
      const url = new URL(String(input));
      calls.push(url.searchParams.get("skip") ?? "");
      const skip = Number(url.searchParams.get("skip"));
      return Response.json(skip === 0
        ? Array.from({ length: 100 }, (_, index) => ({
            id: `job-${index}`, text: "Accountant", categories: { location: "Remote" },
            descriptionPlain: "Budget work", hostedUrl: `https://example.com/${index}`,
            applyUrl: `https://example.com/${index}/apply`,
          }))
        : []);
    }, () => new Date(timestamp));
    const raw = await adapter.fetchJobs(leverSource);
    expect(calls).toEqual(["0", "100"]);
    expect(adapter.normalizeJob(raw[0]!, leverSource)).toMatchObject({
      id: "lever-source:job-0", providerId: "lever",
      title: "Accountant", description: "Budget work", status: "new",
    });
  });

  it("preserves user status and discoveredAt, closes only missing jobs, and restores reopened jobs", async () => {
    const repo = await repository();
    await repo.successfulRefresh(source, [job], timestamp);
    await repo.setStatus(job.id, "saved");
    const later = "2026-01-03T00:00:00.000Z";
    await repo.successfulRefresh(source, [{ ...job, discoveredAt: later }], later);
    expect(await repo.get(job.id)).toMatchObject({ status: "saved", discoveredAt: timestamp, lastSeenAt: later });
    await repo.successfulRefresh(source, [], "2026-01-04T00:00:00.000Z");
    expect(await repo.get(job.id)).toMatchObject({ status: "possibly-closed", statusBeforeClosure: "saved", lastSeenAt: later });
    await repo.successfulRefresh(source, [job], "2026-01-05T00:00:00.000Z");
    expect(await repo.get(job.id)).toMatchObject({ status: "saved", discoveredAt: timestamp });
  });

  it("does not close jobs on failed or invalid refreshes, including partially failed Lever pagination", async () => {
    const repo = await repository();
    await repo.successfulRefresh(source, [job], timestamp);
    const service = new JobDiscoveryService(repo, {
      greenhouse: new GreenhouseAdapter(async () => new Response(null, { status: 503 })),
      lever: new LeverAdapter(async (input) => {
        const skip = new URL(String(input)).searchParams.get("skip");
        return skip === "0" ? Response.json(Array.from({ length: 100 }, (_, i) => ({
          id: String(i), text: "Role", hostedUrl: `https://example.com/${i}`, applyUrl: `https://example.com/${i}`,
        }))) : new Response(null, { status: 503 });
      }),
    }, () => new Date("2026-01-03T00:00:00Z"));
    const leverJob = { ...job, id: "lever-source:old", providerId: "lever" as const, sourceId: "lever-source", sourceJobId: "old" };
    await repo.successfulRefresh(leverSource, [leverJob], timestamp);
    await service.refresh([source, leverSource]);
    expect((await repo.get(job.id))?.status).toBe("new");
    expect((await repo.get(leverJob.id))?.status).toBe("new");
    expect((await repo.sourceStates()).every((state) => state.error?.includes("503"))).toBe(true);
    expect((await repo.sourceStates()).every((state) => state.lastSuccessfulAt === timestamp)).toBe(true);
  });

  it("refuses to reuse a source ID for a different board", async () => {
    const repo = await repository();
    await repo.successfulRefresh(source, [job], timestamp);
    await expect(repo.successfulRefresh({ ...source, boardId: "other" }, [], timestamp)).rejects.toThrow("new source ID");
    expect((await repo.get(job.id))?.status).toBe("new");
  });

  it("uses approved search terms and suppresses only explicit evidence", () => {
    const profile = SearchProfileSchema.parse({
      profileId: "example", version: 1, taxonomyVersion: "1.0.0",
      userInput: { name: "Example", targetIdentity: "Accountant", professionalDirection: "",
        preferredRoleFamilies: [], seedTitles: [], desiredResponsibilities: [], primarySkills: [], transferableSkills: [], negativeKeywords: [] },
      roleFamilies: [], terms: [], approvedRoleFamilyIds: [],
      seedTitles: [{ id: "seed", value: "Accountant", type: "title", status: "seed", source: "user", sourceReference: "profile",
        triggeringInputs: [], rationale: "User title", confidence: 1, roleFamilyIds: [], createdAt: timestamp, updatedAt: timestamp }],
      approvedTitles: [], approvedAdjacentTitles: [], proposedTitles: [], rejectedTitles: [],
      deferredTitles: [], responsibilities: [], proposedResponsibilities: [],
      primarySkills: ["Budget analysis"], transferableSkills: [], proposedSkills: [],
      negativeKeywords: ["commission only"], preferredIndustries: [], excludedIndustries: ["gambling"],
      seniorityPreferences: ["senior"],
      locationRules: { preferredLocations: [{ city: "Portland", region: "Oregon" }], excludedLocations: [{ city: "Boston" }] },
      compensationRules: { currency: "USD", minimumAnnual: 100000 },
      workArrangement: { preferredModes: [] }, workAuthorization: { countries: [], requiresSponsorship: null },
      sourcePreferences: [], queryPlanning: { allowTaxonomyExpansion: true, minimumConfidence: 0.65, maximumQueries: 12 },
    });
    expect(matchJob(job, profile)).toMatchObject({ classification: "STRONG", reasons: expect.arrayContaining(["Skill mentioned: Budget analysis"]) });
    expect(matchJob({ ...job, description: "Commission only" }, profile)).toMatchObject({ classification: "SKIP", dismissReason: "Excluded keyword: commission only" });
    const rejected = {
      ...profile,
      rejectedTitles: [{ ...profile.seedTitles[0]!, status: "rejected" as const }],
    };
    expect(matchJob(job, rejected)).toMatchObject({ classification: "SKIP", dismissReason: "Excluded title" });
    expect(matchJob({ ...job, location: "Boston, MA" }, profile).classification).toBe("SKIP");
    const specificExclusion = {
      ...profile,
      locationRules: { ...profile.locationRules, excludedLocations: [{ city: "Boston", region: "Massachusetts" }] },
    };
    expect(matchJob({ ...job, location: "Cambridge, Massachusetts" }, specificExclusion).classification).not.toBe("SKIP");
    expect(matchJob({ ...job, industryId: "gambling" }, profile).classification).toBe("SKIP");
    expect(matchJob({ ...job, title: "Junior Accountant" }, profile).classification).toBe("SKIP");
    expect(matchJob({ ...job, compensation: { currency: "USD", interval: "yearly", maximum: 90000 } }, profile).classification).toBe("SKIP");
    expect(matchJob({ ...job, compensation: { currency: "EUR", interval: "yearly", maximum: 90000 } }, profile).classification).not.toBe("SKIP");
  });

  it.skipIf(process.env.RESUME_RATT_LIVE_LEVER !== "true")(
    "normalizes live postings from Lever's public demo board", async () => {
      const adapter = new LeverAdapter();
      const live = { ...leverSource, boardId: "leverdemo", companyName: "Lever demo" };
      const raw = await adapter.fetchJobs(live);
      expect(raw.length).toBeGreaterThan(0);
      const normalized = raw.map((item) => adapter.normalizeJob(item, live));
      console.log(`Live Lever proof: ${normalized.length} jobs; first: ${normalized[0]?.title}`);
      expect(normalized[0]?.providerId).toBe("lever");
    }, 45000,
  );
});
