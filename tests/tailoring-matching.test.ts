import { describe, expect, it } from "vitest";
import type { NormalizedJob } from "../lib/job-discovery/model";
import type { CareerLibraryItem } from "../lib/resume/model";
import { findEvidenceOverlap } from "../lib/tailoring/matching";

const job: NormalizedJob = {
  id: "sample:1",
  companyName: "Sample",
  title: "Linux Systems Engineer",
  description: "Maintain Linux servers and automate with Python, PowerShell.",
  providerId: "greenhouse",
  sourceId: "sample",
  sourceJobId: "1",
  sourceUrl: "https://example.test/jobs/1",
  applyUrl: "https://example.test/jobs/1",
  discoveredAt: "2026-01-01T00:00:00.000Z",
  lastSeenAt: "2026-01-01T00:00:00.000Z",
  status: "new",
};

const item: CareerLibraryItem = {
  id: "evidence-1",
  type: "experience",
  canonicalText: "Maintained systems and automated operations.",
  tags: ["systems", "linux"],
  skills: ["Python", "networking"],
  metrics: [],
  verificationStatus: "unverified",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

describe("tailoring evidence overlap", () => {
  it("reports matching tags and skills with their job fields without changing inputs", () => {
    const originalJob = structuredClone(job);
    const originalItem = structuredClone(item);
    const expected = [
      { source: "tag", value: "systems", jobField: "title" },
      { source: "tag", value: "linux", jobField: "title" },
      { source: "tag", value: "linux", jobField: "description" },
      { source: "skill", value: "Python", jobField: "description" },
    ];

    expect(findEvidenceOverlap(job, item)).toEqual(expected);
    expect(findEvidenceOverlap(job, item)).toEqual(expected);
    expect(job).toEqual(originalJob);
    expect(item).toEqual(originalItem);
  });

  it("requires whole phrases and handles a missing description", () => {
    expect(
      findEvidenceOverlap(
        { ...job, title: "Networking Engineer", description: undefined },
        { ...item, tags: ["network", ""], skills: ["Python"] },
      ),
    ).toEqual([]);
  });
});
