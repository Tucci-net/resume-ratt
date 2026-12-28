import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { GreenhouseAdapter } from "../lib/job-discovery/greenhouse";
import { LeverAdapter } from "../lib/job-discovery/lever";
import { JsonJobRepository } from "../lib/job-discovery/repository";
import { JobDiscoveryService } from "../lib/job-discovery/service";
import { compareJobsForReview, compareOpportunitiesForReview, matchJob } from "../lib/job-discovery/matching";
import { groupOpportunities } from "../lib/job-discovery/deduplication";
import { JobVerificationEventSchema, NormalizedJobSchema } from "../lib/job-discovery/model";
import { assessJobFreshness, deriveEmployerVerification, deriveVerificationDisplayState } from "../lib/job-discovery/verification";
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
  it("derives employer state only from complete, current user attestations and flags conflicts", () => {
    const attestation = { employerId: "sample-employer", authorityAttested: true as const, sameOpeningConfirmed: true as const, openingExplicitlyOpen: true as const, method: "USER_ATTESTED" as const };
    const open = { id: "00000000-0000-4000-8000-000000000001", jobId: job.id, recordedAt: timestamp,
      observation: "ACTIVE_APPLICATION_PATH" as const, checkedUrl: job.sourceUrl, employerAttestation: attestation };
    const withEvents = (...events: typeof open[]) => ({ ...job, employerId: "sample-employer", verificationHistory: events });
    expect(JobVerificationEventSchema.safeParse({ ...open, employerAttestation: { ...attestation, openingExplicitlyOpen: undefined } }).success).toBe(false);
    expect(JobVerificationEventSchema.safeParse({ ...open, employerAttestation: { ...attestation, sameOpeningConfirmed: false } }).success).toBe(false);
    expect(deriveEmployerVerification(withEvents(open), new Date("2026-01-09T23:59:59Z"))).toBe("EMPLOYER_VERIFIED");
    expect(deriveEmployerVerification(withEvents(open), new Date("2026-01-10T00:00:00Z"))).toBe("STALE");
    expect(deriveEmployerVerification(withEvents(open), new Date("2026-01-01T00:00:00Z"))).toBe("UNVERIFIED");
    expect(deriveEmployerVerification({ ...job, verificationHistory: [{ ...open, employerAttestation: undefined }] }, new Date(timestamp))).toBe("UNVERIFIED");
    expect(deriveEmployerVerification({ ...job, employerId: "other", verificationHistory: [open] }, new Date(timestamp))).toBe("UNVERIFIED");
    const closed = { ...open, id: "00000000-0000-4000-8000-000000000002",
      checkedUrl: "https://example.com/jobs/1/closed", observation: "EXPLICITLY_CLOSED" as const };
    expect(deriveEmployerVerification({ ...job, employerId: "sample-employer", verificationHistory: [open, closed] }, new Date(timestamp))).toBe("CONFLICT");
    expect(deriveEmployerVerification({ ...job, employerId: "sample-employer", verificationHistory: [closed] }, new Date(timestamp))).toBe("CONFIRMED_CLOSED");
    const notFound = { ...open, observation: "UNAVAILABLE_OR_NOT_FOUND" as const };
    expect(deriveEmployerVerification({ ...job, employerId: "sample-employer", verificationHistory: [notFound] }, new Date(timestamp))).toBe("UNVERIFIED");
  });

  it("retains corrected, retracted and refreshed evidence without resurrecting observations", async () => {
    const repo = await repository();
    const scopedSource = { ...source, employerId: "sample-employer", requisitionNamespace: "req" };
    const original = { ...job, employerId: "sample-employer", requisitionId: "001",
      requisitionEvidence: { employerId: "sample-employer", namespace: "req", rawValue: "001", value: "001", sourceId: source.id,
        sourceField: "requisition_id", sourceUrl: job.sourceUrl, observedAt: timestamp } };
    await repo.successfulRefresh(scopedSource, [original], timestamp);
    await repo.setPull(job.id, 5, "Purpose");
    const attestation = { employerId: "sample-employer", authorityAttested: true as const, sameOpeningConfirmed: true as const, openingExplicitlyOpen: true as const, method: "USER_ATTESTED" as const };
    let updated = await repo.appendVerificationEvent(job.id, "ACTIVE_APPLICATION_PATH", job.sourceUrl, undefined, attestation);
    const first = updated.verificationHistory![0]!.id;
    updated = await repo.appendVerificationEvent(job.id, "EXPLICITLY_CLOSED", job.sourceUrl, undefined, attestation, first);
    const correction = updated.verificationHistory![1]!.id;
    expect(deriveEmployerVerification(updated)).toBe("CONFIRMED_CLOSED");
    await expect(repo.retractVerificationEvent(job.id, first, "Already corrected")).rejects.toThrow("already corrected");
    await expect(repo.retractVerificationEvent(job.id, "00000000-0000-4000-8000-000000000000", "Invalid")).rejects.toThrow("not found");
    updated = await repo.retractVerificationEvent(job.id, correction, "Mistaken report");
    expect(deriveEmployerVerification(updated)).toBe("UNVERIFIED");
    await repo.successfulRefresh(scopedSource, [{ ...original, requisitionId: "002",
      requisitionEvidence: { ...original.requisitionEvidence, rawValue: "002", value: "002", observedAt: "2026-01-03T00:00:00Z" },
      sourceUrl: "https://example.com/jobs/2?ref=x", applyUrl: "https://example.com/jobs/2?ref=x" }], "2026-01-03T00:00:00Z");
    expect(await repo.get(job.id)).toMatchObject({ pull: 5, pull_reason: "Purpose",
      requisitionEvidenceHistory: [expect.objectContaining({ value: "001" })],
      urlHistory: [expect.objectContaining({ sourceUrl: job.sourceUrl })],
      verificationHistory: [expect.objectContaining({ id: first }), expect.objectContaining({ id: correction }), expect.objectContaining({ kind: "retraction", referencesEventId: correction })] });
    await expect(repo.successfulRefresh({ ...scopedSource, employerId: "different" }, [], timestamp)).rejects.toThrow("new source ID");
  });

  it("keeps legacy IDs and verification authority unknown when upgrading a source", async () => {
    const repo = await repository();
    const legacyEvent = { id: "00000000-0000-4000-8000-000000000001", jobId: job.id,
      recordedAt: timestamp, observation: "ACTIVE_APPLICATION_PATH" as const, checkedUrl: job.sourceUrl };
    await repo.upsert({ ...job, requisitionId: "OLD", verificationHistory: [legacyEvent] });
    const scopedSource = { ...source, employerId: "sample-employer", requisitionNamespace: "req" };
    await repo.successfulRefresh(scopedSource, [{ ...job, employerId: "sample-employer", requisitionId: "NEW",
      requisitionEvidence: { employerId: "sample-employer", namespace: "req", rawValue: "NEW", value: "NEW",
        sourceId: source.id, sourceField: "requisition_id", sourceUrl: job.sourceUrl, observedAt: timestamp } }], timestamp);
    const result = await repo.get(job.id);
    expect(result).toMatchObject({ legacyRequisitionIds: ["OLD"], verificationHistory: [legacyEvent] });
    expect(deriveEmployerVerification(result!, new Date(timestamp))).toBe("UNVERIFIED");
    await repo.successfulRefresh(scopedSource, [{ ...job, employerId: "sample-employer" }], "2026-01-03T00:00:00Z");
    expect(await repo.get(job.id)).toMatchObject({ legacyRequisitionIds: ["OLD"],
      requisitionEvidenceHistory: [expect.objectContaining({ value: "NEW" })] });
  });

  it("normalizes Lever jobs and fetches every page", async () => {
    const calls: string[] = [];
    const adapter = new LeverAdapter(async (input) => {
      const url = new URL(String(input));
      calls.push(url.searchParams.get("skip") ?? "");
      const skip = Number(url.searchParams.get("skip"));
      return Response.json(skip === 0
        ? Array.from({ length: 100 }, (_, index) => ({
            id: `job-${index}`, text: "Accountant", categories: { location: "Remote", commitment: "Full-time" },
            descriptionPlain: "Budget work", hostedUrl: `https://example.com/${index}`,
            applyUrl: `https://example.com/${index}/apply`,
          }))
        : []);
    }, () => new Date(timestamp));
    const raw = await adapter.fetchJobs(leverSource);
    expect(calls).toEqual(["0", "100"]);
    expect(adapter.normalizeJob(raw[0]!, leverSource)).toMatchObject({
      id: "lever-source:job-0", providerId: "lever",
      title: "Accountant", description: "Budget work", employment_type: "Full-time", status: "new",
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

  it("persists user Pull, validates it, and ignores provider-supplied Pull on refresh", async () => {
    const repo = await repository();
    await repo.successfulRefresh(source, [{ ...job, pull: 5, pull_reason: "provider claim" }], timestamp);
    expect((await repo.get(job.id))?.pull).toBeUndefined();
    await repo.setPull(job.id, 0, " Paycheck only ");
    await repo.successfulRefresh(source, [{ ...job, pull: 5, pull_reason: "provider claim" }], timestamp);
    expect(await repo.get(job.id)).toMatchObject({ pull: 0, pull_reason: "Paycheck only" });
    await expect(repo.setPull(job.id, 5.5, null)).rejects.toThrow();
    await expect(repo.setPull(job.id, -1, null)).rejects.toThrow();
    await expect(repo.setPull(job.id, 6, null)).rejects.toThrow();
    expect(NormalizedJobSchema.safeParse({ ...job, pull: "5" }).success).toBe(false);
    await repo.setPull(job.id, 5, "Love the product");
    expect(await repo.get(job.id)).toMatchObject({ pull: 5, pull_reason: "Love the product" });
    await repo.setPull(job.id, null, null);
    expect(await repo.get(job.id)).not.toHaveProperty("pull");
  });

  it("keeps grouped sightings and their evidence independent through source refreshes", async () => {
    const repo = await repository();
    const first = { ...job, employerId: "sample-employer", requisitionId: "REQ-42",
      requisitionEvidence: { employerId: "sample-employer", namespace: "req", rawValue: "REQ-42", value: "REQ-42", sourceId: "sample", sourceField: "requisition_id", sourceUrl: job.sourceUrl, observedAt: timestamp } };
    const second = {
      ...job, id: "lever-source:2", sourceId: "lever-source", sourceJobId: "2",
      providerId: "lever" as const, employerId: "sample-employer", requisitionId: "REQ-42",
      sourceUrl: "https://other.example.com/jobs/2", applyUrl: "https://other.example.com/jobs/2",
      requisitionEvidence: { ...first.requisitionEvidence, sourceId: "lever-source", sourceUrl: "https://other.example.com/jobs/2" },
    };
    const firstSource = { ...source, employerId: "sample-employer", requisitionNamespace: "req" };
    const secondSource = { ...leverSource, employerId: "sample-employer", requisitionNamespace: "req" };
    await repo.successfulRefresh(firstSource, [first], timestamp);
    await repo.successfulRefresh(secondSource, [second], timestamp);
    await repo.setPull(first.id, 5, "Belief in product");
    await repo.setStatus(second.id, "saved");
    await repo.appendVerificationEvent(second.id, "EXPLICITLY_CLOSED", second.sourceUrl, "Closed");
    await repo.successfulRefresh(firstSource, [], "2026-01-03T00:00:00Z");
    await repo.failedRefresh(secondSource, "2026-01-04T00:00:00Z", "unavailable");
    const groups = groupOpportunities(await repo.list());
    expect(groups).toHaveLength(1);
    expect(groups[0]?.sightings).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: first.id, status: "possibly-closed", pull: 5, lastSeenAt: timestamp }),
      expect.objectContaining({ id: second.id, status: "saved", lastSeenAt: timestamp,
        verificationHistory: [expect.objectContaining({ observation: "EXPLICITLY_CLOSED", checkedUrl: second.sourceUrl, userNotes: "Closed" })] }),
    ]));
    await repo.successfulRefresh(firstSource, [first], "2026-01-05T00:00:00Z");
    expect(await repo.get(first.id)).toMatchObject({ status: "new", pull: 5, requisitionId: "REQ-42" });
    expect(await repo.get(second.id)).toMatchObject({ status: "saved", lastSeenAt: timestamp });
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
    const localProfile = { ...profile, locationRules: { ...profile.locationRules, willingToRelocate: false } };
    expect(matchJob(job, localProfile).location_fit).toBe("PREFERRED");
    expect(matchJob({ ...job, location: "Hillsboro, OR" }, localProfile).location_fit).toBe("NEARBY");
    expect(matchJob({ ...job, location: "Vancouver, WA" }, localProfile).location_fit).toBe("NEARBY");
    const configuredNearby = { ...localProfile, locationRules: { ...localProfile.locationRules, nearbyLocations: [{ city: "Salem", region: "OR" }] } };
    expect(matchJob({ ...job, location: "Salem, Oregon" }, configuredNearby).location_fit).toBe("NEARBY");
    expect(matchJob({ ...job, location: "Hillsboro, OR" }, configuredNearby).location_fit).toBe("NONLOCAL_REVIEW");
    expect(matchJob({ ...job, location: "Madison, WI" }, localProfile).location_fit).toBe("NONLOCAL_REVIEW");
    expect(matchJob({ ...job, location: "Remote - US" }, localProfile).location_fit).toBe("REMOTE_REVIEW");
    expect(matchJob({ ...job, location: "Portland, OR; Madison, WI" }, localProfile).location_fit).toBe("UNKNOWN");
    const strong = { ...job, pull: 0 };
    const stretch = { ...job, title: "Researcher", description: "", pull: 5 };
    const nonlocal = { ...stretch, location: "Madison, WI" };
    const results = [strong, nonlocal, stretch].map((item) => ({ job: item, match: matchJob(item, localProfile) })).sort(compareJobsForReview);
    expect(results.map((item) => item.job)).toEqual([stretch, strong, nonlocal]);
    expect(results[0]!.match.technical_fit).toBe("STRETCH");
    expect(results[1]!.match.technical_fit).toBe("STRONG");
    const ratings = [0, 1, 2, undefined, 3, 4, 5].map((pull) => {
      const item = { ...job, pull };
      return { job: item, match: matchJob(item, localProfile) };
    }).sort(compareJobsForReview);
    expect(ratings.map((item) => item.job.pull)).toEqual([5, 4, 3, undefined, 2, 1, 0]);
    expect(matchJob({ ...job, employment_type: "Full-time" }, localProfile)).toMatchObject({
      employment_type: "Full-time", verified_open: "NOT_VERIFIED",
      seniority_fit: "Unknown", compensation_fit: "Unknown",
    });
    const now = new Date("2026-01-03T00:00:00Z");
    const old = { ...job, id: "old", pull: 5, lastSeenAt: "2025-12-01T00:00:00Z" };
    const current = { ...job, id: "current", pull: 0 };
    const closed = {
      ...job, id: "closed", pull: 5,
      verificationHistory: [{
        id: "00000000-0000-4000-8000-000000000001", jobId: "closed",
        recordedAt: timestamp, observation: "EXPLICITLY_CLOSED" as const, checkedUrl: job.sourceUrl,
      }],
    };
    const ordered = [closed, old, current]
      .map((item) => ({ job: item, match: matchJob(item, localProfile, now) }))
      .sort(compareJobsForReview);
    expect(ordered.map((item) => item.job.id)).toEqual(["current", "old", "closed"]);
    const evaluated = (item: NormalizedJob) => ({ job: item, match: matchJob(item, localProfile, now) });
    const currentItem = evaluated(current);
    const oldItem = evaluated(old);
    const closedItem = evaluated(closed);
    expect(compareOpportunitiesForReview(
      { sightings: [currentItem, closedItem] },
      { sightings: [oldItem] },
    )).toBeGreaterThan(0);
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

  describe("job verification", () => {
    it("expires open checks and source sightings at eight days without claiming closure", () => {
      const observed = {
        ...job,
        verificationHistory: [{
          id: "00000000-0000-4000-8000-000000000001",
          jobId: job.id,
          recordedAt: timestamp,
          observation: "ACTIVE_APPLICATION_PATH" as const,
          checkedUrl: job.sourceUrl,
        }],
      };
      const before = new Date("2026-01-09T23:59:59.999Z");
      const boundary = new Date("2026-01-10T00:00:00.000Z");
      expect(deriveVerificationDisplayState(observed, before).displayState).toBe("MANUALLY_VERIFIED_OPEN");
      expect(assessJobFreshness(observed, before)).toEqual({ source: "RECENT", review: "CURRENT_MANUAL" });
      expect(deriveVerificationDisplayState(observed, boundary).displayState).toBe("OPEN_CHECK_STALE");
      expect(assessJobFreshness(observed, boundary)).toEqual({ source: "STALE", review: "RECHECK" });
      expect(assessJobFreshness({ ...job }, boundary)).toEqual({ source: "STALE", review: "RECHECK" });
      expect(assessJobFreshness({ ...observed, lastSeenAt: boundary.toISOString() }, boundary))
        .toEqual({ source: "RECENT", review: "RECHECK" });
      expect(assessJobFreshness({ ...job, lastSeenAt: "2026-01-11T00:00:00Z" }, boundary)).toEqual({ source: "FUTURE", review: "RECHECK" });
      expect(deriveVerificationDisplayState(observed, new Date("2026-01-01T00:00:00Z")).displayState).toBe("CHECK_IN_FUTURE");
    });

    it("separates recent board sightings, manual evidence, and conflicting closure evidence", () => {
      const now = new Date("2026-01-03T00:00:00Z");
      const event = {
        id: "00000000-0000-4000-8000-000000000001",
        jobId: job.id,
        recordedAt: timestamp,
        observation: "ACTIVE_APPLICATION_PATH" as const,
        checkedUrl: job.sourceUrl,
      };
      expect(assessJobFreshness(job, now)).toEqual({ source: "RECENT", review: "RECENT_SOURCE" });
      expect(assessJobFreshness({ ...job, verificationHistory: [event] }, now).review).toBe("CURRENT_MANUAL");
      expect(assessJobFreshness({ ...job, status: "possibly-closed", verificationHistory: [event] }, now))
        .toEqual({ source: "MISSING", review: "CONFLICT" });
      expect(assessJobFreshness({ ...job, verificationHistory: [{ ...event, observation: "EXPLICITLY_CLOSED" }] }, now).review).toBe("CONFLICT");
      expect(assessJobFreshness({ ...job, verificationHistory: [{ ...event, observation: "AMBIGUOUS" }] }, now).review).toBe("RECHECK");
    });

    it("preserves verification evidence through missing, failed, and reopened refreshes", async () => {
      const repo = await repository();
      await repo.successfulRefresh(source, [job], timestamp);
      await repo.appendVerificationEvent(job.id, "ACTIVE_APPLICATION_PATH", job.sourceUrl);
      await repo.failedRefresh(source, "2026-01-03T00:00:00Z", "unavailable");
      expect((await repo.get(job.id))?.status).toBe("new");
      await repo.successfulRefresh(source, [], "2026-01-04T00:00:00Z");
      const missing = (await repo.get(job.id))!;
      expect(missing.verificationHistory).toHaveLength(1);
      expect(assessJobFreshness(missing).review).toBe("CONFLICT");
      await repo.successfulRefresh(source, [job], "2026-01-05T00:00:00Z");
      const reopened = (await repo.get(job.id))!;
      expect(reopened.status).toBe("new");
      expect(reopened.verificationHistory).toHaveLength(1);
      expect(assessJobFreshness(reopened).review).toBe("CURRENT_MANUAL");
    });

    it("records verification event and derives display state", async () => {
      const repo = await repository();
      await repo.upsert(job);

      const verified = await repo.appendVerificationEvent(
        job.id,
        "ACTIVE_APPLICATION_PATH",
        "https://example.com/jobs/1/apply",
        "Found active posting on careers site",
      );

      expect(verified.verificationHistory).toHaveLength(1);
      expect(verified.verificationHistory![0]!.observation).toBe("ACTIVE_APPLICATION_PATH");
      expect(verified.verificationHistory![0]!.userNotes).toBe("Found active posting on careers site");

      const display = deriveVerificationDisplayState(verified);
      expect(display.displayState).toBe("MANUALLY_VERIFIED_OPEN");
      expect(display.checkedDate).toBeDefined();
      expect(display.checkedUrl).toBe("https://example.com/jobs/1/apply");
    });

    it("preserves append-only history with open->closed->open transitions", async () => {
      const repo = await repository();
      await repo.upsert(job);

      const v1 = await repo.appendVerificationEvent(job.id, "ACTIVE_APPLICATION_PATH", "https://example.com/jobs/1");
      expect(v1.verificationHistory).toHaveLength(1);
      expect(v1.verificationHistory![0]!.observation).toBe("ACTIVE_APPLICATION_PATH");

      const v2 = await repo.appendVerificationEvent(job.id, "EXPLICITLY_CLOSED", "https://example.com/jobs/1");
      expect(v2.verificationHistory).toHaveLength(2);
      expect(deriveVerificationDisplayState(v2).displayState).toBe("MANUALLY_VERIFIED_CLOSED");

      const v3 = await repo.appendVerificationEvent(job.id, "ACTIVE_APPLICATION_PATH", "https://example.com/jobs/1");
      expect(v3.verificationHistory).toHaveLength(3);
      expect(deriveVerificationDisplayState(v3).displayState).toBe("MANUALLY_VERIFIED_OPEN");
    });

    it("distinguishes unavailable/not-found from closed", async () => {
      const repo = await repository();
      await repo.upsert(job);

      const unavailable = await repo.appendVerificationEvent(
        job.id,
        "UNAVAILABLE_OR_NOT_FOUND",
        "https://example.com/jobs/not-found",
      );
      expect(deriveVerificationDisplayState(unavailable).displayState).toBe("COULD_NOT_VERIFY");

      const ambiguous = await repo.appendVerificationEvent(
        job.id,
        "AMBIGUOUS",
        "https://example.com/jobs/ambiguous",
      );
      expect(deriveVerificationDisplayState(ambiguous).displayState).toBe("COULD_NOT_VERIFY");
    });

    it("requires valid http(s) URL for active and closed observations", async () => {
      const repo = await repository();
      await repo.upsert(job);

      await expect(
        repo.appendVerificationEvent(job.id, "ACTIVE_APPLICATION_PATH", "ftp://example.com/jobs/1"),
      ).rejects.toThrow();

      await expect(
        repo.appendVerificationEvent(job.id, "EXPLICITLY_CLOSED", "javascript:void(0)"),
      ).rejects.toThrow();
    });

    it("allows http(s) URLs for unavailable and ambiguous observations", async () => {
      const repo = await repository();
      await repo.upsert(job);

      const v1 = await repo.appendVerificationEvent(
        job.id,
        "UNAVAILABLE_OR_NOT_FOUND",
        "https://example.com/jobs/1",
      );
      expect(v1.verificationHistory).toHaveLength(1);

      const v2 = await repo.appendVerificationEvent(job.id, "AMBIGUOUS", "http://example.com/jobs/2");
      expect(v2.verificationHistory).toHaveLength(2);
    });

    it("jobs without verificationHistory still load and display as NOT_VERIFIED", async () => {
      const repo = await repository();
      await repo.upsert(job);

      const retrieved = await repo.get(job.id);
      expect(retrieved!.verificationHistory).toBeUndefined();
      expect(deriveVerificationDisplayState(retrieved!).displayState).toBe("NOT_VERIFIED");
    });

    it("persists verification history through reload", async () => {
      const repo = await repository();
      await repo.upsert(job);

      await repo.appendVerificationEvent(
        job.id,
        "ACTIVE_APPLICATION_PATH",
        "https://example.com/careers/apply",
        "Posting is live",
      );

      const reloaded = await repo.get(job.id);
      expect(reloaded!.verificationHistory).toHaveLength(1);
      expect(reloaded!.verificationHistory![0]!.observation).toBe("ACTIVE_APPLICATION_PATH");
      expect(reloaded!.verificationHistory![0]!.userNotes).toBe("Posting is live");
    });

    it("provider refresh does not modify manual verification state", async () => {
      const repo = await repository();
      await repo.upsert(job);

      const verified = await repo.appendVerificationEvent(
        job.id,
        "EXPLICITLY_CLOSED",
        "https://example.com/jobs/1",
      );
      expect(verified.verificationHistory).toHaveLength(1);

      // Simulate a provider refresh that sees the job again
      await repo.successfulRefresh(source, [job], "2026-01-10T00:00:00.000Z");

      const after = await repo.get(job.id);
      expect(after!.verificationHistory).toHaveLength(1);
      expect(after!.verificationHistory![0]!.observation).toBe("EXPLICITLY_CLOSED");
    });

    it("derives latest event as display state", async () => {
      const repo = await repository();
      await repo.upsert(job);

      await repo.appendVerificationEvent(job.id, "ACTIVE_APPLICATION_PATH", "https://example.com/1");
      await repo.appendVerificationEvent(job.id, "UNAVAILABLE_OR_NOT_FOUND", "https://example.com/2");
      const final = await repo.get(job.id);

      const display = deriveVerificationDisplayState(final!);
      expect(display.displayState).toBe("COULD_NOT_VERIFY");
      expect(display.checkedUrl).toBe("https://example.com/2");
    });

    it("handles malformed persisted verification data gracefully", async () => {
      const repo = await repository();
      const badJob: NormalizedJob = {
        ...job,
        verificationHistory: [
          {
            id: "not-a-uuid",
            jobId: job.id,
            recordedAt: "2026-01-01T00:00:00Z",
            observation: "ACTIVE_APPLICATION_PATH",
            checkedUrl: "https://example.com/jobs/1",
          },
          // Deliberately bypass static typing to test runtime schema rejection.
        ] as unknown as NormalizedJob["verificationHistory"]
      };

      // Attempting to upsert invalid verification history should fail validation
      await expect(repo.upsert(badJob)).rejects.toThrow();
    });
  });
});
