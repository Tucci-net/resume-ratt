import { describe, expect, it } from "vitest";
import { groupOpportunities } from "../lib/job-discovery/deduplication";
import type { NormalizedJob } from "../lib/job-discovery/model";

const job: NormalizedJob = {
  id: "board-a:1", companyName: "Example", employerId: "example", title: "Engineer",
  location: "Portland, OR", providerId: "greenhouse", sourceId: "board-a",
  sourceJobId: "1", sourceUrl: "https://example.com/jobs/123",
  applyUrl: "https://example.com/jobs/123",
  discoveredAt: "2026-01-01T00:00:00Z", lastSeenAt: "2026-01-02T00:00:00Z",
  status: "new",
};
const other: NormalizedJob = {
  ...job, id: "board-b:2", sourceId: "board-b", sourceJobId: "2",
  providerId: "lever", sourceUrl: "https://other.example.com/jobs/2",
};
function evidence(item: NormalizedJob, value: string, namespace = "employer-req") {
  return {
    employerId: item.employerId!, namespace, rawValue: value, value,
    sourceId: item.sourceId, sourceField: "requisition_id",
    sourceUrl: item.sourceUrl, observedAt: item.lastSeenAt,
  };
}

describe("opportunity grouping", () => {
  it("groups matching employer requisitions while preserving each complete sighting", () => {
    const first = { ...job, requisitionId: "REQ-42", requisitionEvidence: evidence(job, "REQ-42"), pull: 5, pull_reason: "Product" };
    const second: NormalizedJob = {
      ...other, companyName: "  EXAMPLE  ", requisitionId: "REQ-42", status: "possibly-closed",
      applyUrl: other.sourceUrl,
      requisitionEvidence: evidence(other, "REQ-42"),
      lastSeenAt: "2025-12-01T00:00:00Z",
      verificationHistory: [{
        id: "00000000-0000-4000-8000-000000000001", jobId: other.id,
        recordedAt: "2026-01-01T00:00:00Z", observation: "EXPLICITLY_CLOSED",
        checkedUrl: other.sourceUrl, userNotes: "Closed on source",
      }],
    };
    const groups = groupOpportunities([second, first]);
    expect(groups).toEqual([{
      id: first.id, sightings: [first, second],
      matchReasons: ["Same employer, issuer namespace, and requisition ID"], ambiguous: false,
    }]);
  });

  it("groups identical job-detail links across sources, including application links", () => {
    const groups = groupOpportunities([job, other]);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.matchReasons).toEqual(["Same employer and job-detail URL"]);
    expect(groups[0]?.sightings.map((item) => item.sourceUrl)).toEqual([job.sourceUrl, other.sourceUrl]);
  });

  it("recognizes exact Lever hosted job URLs without treating other Lever paths as jobs", () => {
    const url = "https://jobs.lever.co/example/01234567-89ab-cdef-0123-456789abcdef";
    expect(groupOpportunities([
      { ...job, sourceUrl: url, applyUrl: url },
      { ...other, sourceUrl: url, applyUrl: url },
    ])).toHaveLength(1);
    const board = "https://jobs.lever.co/example";
    expect(groupOpportunities([
      { ...job, sourceUrl: board, applyUrl: board },
      { ...other, sourceUrl: board, applyUrl: board },
    ])).toHaveLength(2);
  });

  it("does not group generic links, title-only matches, different employers, or different query strings", () => {
    const generic = { ...job, sourceUrl: "https://example.com/jobs/search", applyUrl: "https://example.com/jobs/search" };
    const sameGeneric = { ...other, sourceUrl: generic.sourceUrl, applyUrl: generic.applyUrl };
    expect(groupOpportunities([generic, sameGeneric])).toHaveLength(2);
    expect(groupOpportunities([job, { ...other, companyName: "Other", employerId: "other-employer" }])).toHaveLength(2);
    expect(groupOpportunities([job, {
      ...other, sourceUrl: "https://example.com/jobs/123?location=2",
      applyUrl: "https://example.com/jobs/123?location=2",
    }])).toHaveLength(2);
  });

  it("uses employer and issuer scopes, never legacy IDs or names as identity", () => {
    const a = { ...job, requisitionId: "001", requisitionEvidence: evidence(job, "001"), applyUrl: job.sourceUrl };
    const b = { ...other, requisitionId: "001", requisitionEvidence: evidence(other, "001"), applyUrl: other.sourceUrl };
    expect(groupOpportunities([a, b])).toHaveLength(1);
    const otherEmployer = { ...b, employerId: "other", requisitionEvidence: { ...b.requisitionEvidence, employerId: "other" } };
    expect(groupOpportunities([a, otherEmployer])).toHaveLength(2);
    expect(groupOpportunities([a, { ...b, requisitionEvidence: evidence(other, "001", "different-issuer") }])).toHaveLength(2);
    const legacy = { ...b, requisitionEvidence: undefined };
    const groups = groupOpportunities([a, legacy]);
    expect(groups).toHaveLength(2);
    expect(groups.every((group) => group.ambiguous)).toBe(true);
    expect(groupOpportunities([{ ...job, employerId: undefined }, { ...other, employerId: undefined }])).toHaveLength(2);
  });

  it("leaves conflicts and transitive ambiguity separate and visible", () => {
    for (const conflicting of [
      { ...other, requisitionId: "REQ-2" },
      { ...other, title: "Designer" },
      { ...other, location: "Seattle, WA" },
      { ...other, sourceId: job.sourceId },
    ]) {
      const groups = groupOpportunities([{ ...job, requisitionId: "REQ-1" }, conflicting]);
      expect(groups).toHaveLength(2);
      expect(groups.every((group) => group.ambiguous)).toBe(true);
    }

    const bridge = { ...other, requisitionId: "REQ-1", applyUrl: "https://example.com/jobs/999" };
    const third = {
      ...other, id: "board-c:3", sourceId: "board-c",
      sourceUrl: bridge.applyUrl, applyUrl: bridge.applyUrl, requisitionId: "REQ-2",
    };
    const groups = groupOpportunities([{ ...job, requisitionId: "REQ-1" }, bridge, third]);
    expect(groups).toHaveLength(3);
    expect(groups.every((group) => group.ambiguous)).toBe(true);
  });
});
