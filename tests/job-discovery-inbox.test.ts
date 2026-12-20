import { describe, expect, it } from "vitest";
import { ApplicationSchema } from "../lib/application-history/model";
import type { Application } from "../lib/application-history/model";
import {
  applicationEntry, defaultInboxFilters, filterInbox, opportunityEntry,
} from "../lib/job-discovery/inbox";
import type { InboxOpportunity } from "../lib/job-discovery/inbox";
import type { NormalizedJob } from "../lib/job-discovery/model";

const date = "2026-01-01T00:00:00Z";
const families = [
  { id: "software", label: "Software", terms: ["Software Engineer", "Developer"] },
  { id: "operations", label: "Operations", terms: ["Operator"] },
];
const job: NormalizedJob = {
  id: "board:1", providerId: "greenhouse", sourceId: "board", sourceJobId: "1",
  title: "Software Engineer", companyName: "Example", description: "Supports medical systems",
  location: "Portland, OR", sourceUrl: "https://example.com/job/1", applyUrl: "https://example.com/job/1",
  discoveredAt: date, lastSeenAt: date, status: "new",
  compensation: { currency: "USD", interval: "year", minimum: 80000 },
};

function opportunity(sighting: NormalizedJob, classification: "STRONG" | "REVIEW" | "STRETCH" | "SKIP" = "REVIEW"): InboxOpportunity {
  return { sightings: [{ job: sighting, match: { classification } }] };
}

function application(id: string, type: "STARTED" | "SUBMITTED", opening: Application["opening"] = {
  sourceKind: "pasted", jobId: "pasted:one", title: "Historical Analyst",
  description: "Original text", discoveredAt: date, lastSeenAt: date,
}, createdAt = date, activity: { recordedAt: string; occurredAt?: string } = { recordedAt: date }): Application {
  return ApplicationSchema.parse({
    id, profileId: "user", createdAt, createdBy: "USER", opening,
    events: [{ id: "00000000-0000-4000-8000-000000000010", type, ...activity }],
  });
}

const started = application("00000000-0000-4000-8000-000000000001", "STARTED");
const submitted = application("00000000-0000-4000-8000-000000000002", "SUBMITTED");

describe("stored inbox filtering", () => {
  it("combines filters against one sighting rather than mixing unrelated grouped metadata", () => {
    const other = { ...job, id: "lever:2", providerId: "lever" as const, sourceId: "lever", location: "Boston, MA" };
    const group: InboxOpportunity = { sightings: [
      { job, match: { classification: "STRONG" } },
      { job: other, match: { classification: "REVIEW" } },
    ] };
    const entry = opportunityEntry(group, [], families);
    const filters = { ...defaultInboxFilters, search: "medical", source: "provider:lever", location: "Portland",
      roleFamily: "software", reviewStatus: "new", compensation: "known" as const };
    expect(filterInbox([entry], filters, 1, 10).total).toBe(0);
    expect(filterInbox([entry], { ...filters, source: "provider:greenhouse" }, 1, 10).total).toBe(1);
    expect(filterInbox([entry], { ...filters, source: "provider:greenhouse", search: "no such phrase", includeUnknown: false }, 1, 10).total).toBe(0);
  });

  it("includes unknown location, compensation, and family only as clearly uncertain matches", () => {
    const unknown = { ...job, description: undefined, location: undefined, compensation: undefined, title: "Unclassified" };
    const entry = opportunityEntry(opportunity(unknown), [], families);
    const filters = { ...defaultInboxFilters, search: "systems", location: "Portland", roleFamily: "software", compensation: "known" as const };
    expect(filterInbox([entry], filters, 1, 10).items[0]?.uncertain).toBe(true);
    expect(filterInbox([entry], { ...filters, includeUnknown: false }, 1, 10).total).toBe(0);
    expect(filterInbox([entry], { ...defaultInboxFilters, roleFamily: "UNKNOWN", compensation: "unknown" }, 1, 10).total).toBe(1);
  });

  it("preserves default order, sorts stably and clamps pagination after changes", () => {
    const entries = Array.from({ length: 13 }, (_, index) => {
      const current = {
        ...job, id: `board:${index}`, sourceJobId: String(index),
        pull: index === 0 || index === 1 ? 5 : undefined,
        firstPublishedAt: index === 6 ? "2026-03-01T00:00:00Z" : undefined,
        closingDate: index === 2 ? "2026-02-01T00:00:00Z" : index === 3 ? "2025-12-01T00:00:00Z" : undefined,
      };
      return opportunityEntry(opportunity(current, index === 4 ? "STRONG" : "REVIEW"), [], families);
    });
    const first = filterInbox(entries, defaultInboxFilters, 1, 10);
    expect(first.total).toBe(13);
    expect(first.items.map(({ item }) => item.sightings[0]!.job.id)).toEqual(entries.slice(0, 10).map(({ item }) => item.sightings[0]!.job.id));
    expect(filterInbox(entries, defaultInboxFilters, 99, 10)).toMatchObject({ page: 2, pages: 2, total: 13 });
    expect(filterInbox([], defaultInboxFilters, 99, 10)).toMatchObject({ page: 1, pages: 1, total: 0, items: [] });
    expect(filterInbox(entries, { ...defaultInboxFilters, sort: "pull" }, 1, 10).items.slice(0, 2).map(({ item }) => item.sightings[0]!.job.id)).toEqual(["board:0", "board:1"]);
    expect(filterInbox(entries, { ...defaultInboxFilters, sort: "newest" }, 1, 10).items[0]?.item.sightings[0]?.job.id).toBe("board:6");
    expect(filterInbox(entries, { ...defaultInboxFilters, sort: "relevance" }, 1, 10).items[0]?.item.sightings[0]?.job.id).toBe("board:4");
    const closing = filterInbox(entries, { ...defaultInboxFilters, sort: "closing" }, 1, 10, Date.parse(date));
    expect(closing.items.slice(0, 3).map(({ item }) => item.sightings[0]!.job.id)).toEqual(["board:2", "board:3", "board:0"]);
  });

  it("keeps historical attempts without jobs and does not infer a submission from STARTED", () => {
    const entries = [applicationEntry(started, [], families), applicationEntry(submitted, [], families)];
    expect(filterInbox(entries, defaultInboxFilters, 1, 10).total).toBe(2);
    const submittedOnly = filterInbox(entries, { ...defaultInboxFilters, applicationStatus: "SUBMITTED" }, 1, 10);
    expect(submittedOnly.items.map(({ item }) => item.id)).toEqual([submitted.id]);
    const unknownSalary = filterInbox(entries, { ...defaultInboxFilters, compensation: "known" }, 1, 10);
    expect(unknownSalary.items).toHaveLength(2);
    expect(unknownSalary.items.every((item) => item.uncertain)).toBe(true);
    expect(filterInbox(entries, { ...defaultInboxFilters, compensation: "known", includeUnknown: false }, 1, 10).total).toBe(0);
    expect(started.opening).not.toHaveProperty("employerName");
    expect(started.opening).not.toHaveProperty("location");
  });

  it("uses only exact application identity and effective corrected status", () => {
    const corrected = ApplicationSchema.parse({
      ...submitted,
      events: [...submitted.events, {
        id: "00000000-0000-4000-8000-000000000011", type: "CORRECTION",
        referencesEventId: submitted.events[0]!.id, reason: "Not submitted",
        recordedAt: date, replacement: { type: "STARTED" },
      }],
    });
    const matching: InboxOpportunity = {
      ...opportunity(job),
      applicationReview: { relation: "EXACT", reasons: [], applicationIds: [corrected.id], visibility: "NORMAL" },
    };
    const exact = opportunityEntry(matching, [corrected], families);
    expect(filterInbox([exact], { ...defaultInboxFilters, applicationStatus: "SUBMITTED", includeUnknown: false }, 1, 10).total).toBe(0);
    expect(filterInbox([exact], { ...defaultInboxFilters, applicationStatus: "STARTED", includeUnknown: false }, 1, 10).total).toBe(1);
    const probable = opportunityEntry({ ...matching, applicationReview: { ...matching.applicationReview!, relation: "PROBABLE" } }, [corrected], families);
    expect(filterInbox([probable], { ...defaultInboxFilters, applicationStatus: "STARTED", includeUnknown: false }, 1, 10).total).toBe(0);
    expect(filterInbox([probable], { ...defaultInboxFilters, applicationStatus: "UNKNOWN" }, 1, 10).total).toBe(1);
  });

  it("sorts old postings by recent application activity ahead of newer postings with older activity", () => {
    const oldPostingRecentActivity = application(
      "00000000-0000-4000-8000-000000000003", "SUBMITTED",
      { ...started.opening, firstPublishedAt: "2020-01-01T00:00:00Z" },
      "2026-01-03T00:00:00Z",
      { recordedAt: "2026-01-04T00:00:00Z", occurredAt: "2026-02-01T00:00:00Z" },
    );
    const newPostingOlderActivity = application(
      "00000000-0000-4000-8000-000000000004", "SUBMITTED",
      { ...started.opening, firstPublishedAt: "2026-03-01T00:00:00Z" },
      "2025-01-03T00:00:00Z",
      { recordedAt: "2025-01-04T00:00:00Z", occurredAt: "2025-02-01T00:00:00Z" },
    );
    const result = filterInbox(
      [oldPostingRecentActivity, newPostingOlderActivity].map((item) => applicationEntry(item, [], families)),
      { ...defaultInboxFilters, sort: "newest" }, 1, 10,
    );
    expect(result.items.map(({ item }) => item.id)).toEqual([
      oldPostingRecentActivity.id, newPostingOlderActivity.id,
    ]);
  });

  it("keeps multiple attempts for the same job distinct and orders by each attempt's activity", () => {
    const opening = { ...started.opening, jobId: "board:shared", firstPublishedAt: "2026-03-01T00:00:00Z" };
    const earlierAttempt = application(
      "00000000-0000-4000-8000-000000000005", "STARTED", opening,
      "2026-01-01T00:00:00Z", { recordedAt: "2026-01-02T00:00:00Z" },
    );
    const laterAttempt = application(
      "00000000-0000-4000-8000-000000000006", "SUBMITTED", opening,
      "2026-01-03T00:00:00Z", { recordedAt: "2026-01-04T00:00:00Z" },
    );
    const result = filterInbox(
      [earlierAttempt, laterAttempt].map((item) => applicationEntry(item, [], families)),
      { ...defaultInboxFilters, sort: "newest" }, 1, 10,
    );
    expect(result.total).toBe(2);
    expect(result.items.map(({ item }) => item.id)).toEqual([laterAttempt.id, earlierAttempt.id]);
  });

  it("falls back to attempt creation for fully retracted activity and leaves missing opening metadata unknown", () => {
    const noOptionalMetadata: Application["opening"] = {
      sourceKind: "pasted", jobId: "pasted:unknown", title: "Unknown metadata",
      description: "Original text", discoveredAt: "2020-01-01T00:00:00Z", lastSeenAt: "2020-01-01T00:00:00Z",
    };
    const retracted = ApplicationSchema.parse({
      ...application(
        "00000000-0000-4000-8000-000000000007", "STARTED", noOptionalMetadata,
        "2026-01-20T00:00:00Z", { recordedAt: "2026-01-21T00:00:00Z" },
      ),
      events: [
        { id: "00000000-0000-4000-8000-000000000010", type: "STARTED", recordedAt: "2026-01-21T00:00:00Z" },
        { id: "00000000-0000-4000-8000-000000000011", type: "RETRACTION", recordedAt: "2026-01-22T00:00:00Z",
          referencesEventId: "00000000-0000-4000-8000-000000000010", reason: "Retract test event" },
      ],
    });
    const newerPosting = application(
      "00000000-0000-4000-8000-000000000008", "STARTED",
      { ...started.opening, firstPublishedAt: "2026-03-01T00:00:00Z" },
      "2026-01-01T00:00:00Z", { recordedAt: "2026-01-19T00:00:00Z" },
    );
    const result = filterInbox(
      [newerPosting, retracted].map((item) => applicationEntry(item, [], families)),
      { ...defaultInboxFilters, sort: "newest" }, 1, 10,
    );
    expect(result.items.map(({ item }) => item.id)).toEqual([retracted.id, newerPosting.id]);
    expect(retracted.opening).not.toHaveProperty("employerName");
    expect(retracted.opening).not.toHaveProperty("location");
  });
});
