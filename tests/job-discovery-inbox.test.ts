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

function application(id: string, type: "STARTED" | "SUBMITTED", opening = {
  sourceKind: "pasted", jobId: "pasted:one", title: "Historical Analyst",
  description: "Original text", discoveredAt: date, lastSeenAt: date,
}): Application {
  return ApplicationSchema.parse({
    id, profileId: "user", createdAt: date, createdBy: "USER", opening,
    events: [{ id: "00000000-0000-4000-8000-000000000010", type, recordedAt: date }],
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
});
