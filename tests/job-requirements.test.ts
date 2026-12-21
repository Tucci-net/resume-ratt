import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { NormalizedJob } from "../lib/job-discovery/model";
import { matchRequirementsToEvidence } from "../lib/job-requirements/evidence-matching";
import type { JobRequirement } from "../lib/job-requirements/model";
import { JobRequirementError, JsonJobRequirementRepository } from "../lib/job-requirements/repository";
import { sourceTextUnits, suggestRequirements } from "../lib/job-requirements/suggestions";
import type { CareerLibraryItem, EvidenceRecord } from "../lib/resume/model";

// Synthetic USAJOBS-shaped posting; no real announcement is referenced.
const usaJob: NormalizedJob = {
  id: "usajobs:SYN-1", companyName: "Synthetic Agency", title: "IT Specialist (SYSADMIN)", providerId: "usajobs",
  sourceId: "usajobs", sourceJobId: "SYN-1", sourceUrl: "https://example.com/job/1", applyUrl: "https://example.com/job/1",
  discoveredAt: "2026-03-01T00:00:00.000Z", lastSeenAt: "2026-03-02T00:00:00.000Z", status: "new",
  rawSource: {
    providerId: "usajobs",
    search: { keyword: "IT Specialist" },
    item: {
      MatchedObjectId: "SYN-1",
      MatchedObjectDescriptor: {
        QualificationSummary: "Experience administering Linux servers.<br>Experience with PowerShell scripting.",
        UserArea: { Details: { Requirements: "• U.S. Citizenship required\n• Background investigation", Education: "" } },
      },
    },
  },
};
const greenhouseJob: NormalizedJob = { ...usaJob, id: "gh:1", providerId: "greenhouse", sourceId: "gh", rawSource: undefined };

const directories: string[] = [];
afterEach(async () => {
  for (const directory of directories.splice(0)) await rm(directory, { recursive: true, force: true });
});
async function repository() {
  const directory = await mkdtemp(path.join(os.tmpdir(), "resume-ratt-requirements-"));
  directories.push(directory);
  const file = path.join(directory, "job-requirements.json");
  return { file, repo: new JsonJobRequirementRepository(file, () => new Date("2026-03-05T00:00:00.000Z")) };
}

describe("3A-0 requirement suggestions", () => {
  it("splits only on structure present in the source text", () => {
    expect(sourceTextUnits("<ul><li>First item</li><li>Second &amp; third</li></ul>")).toEqual(["First item", "Second & third"]);
    expect(sourceTextUnits("One paragraph without breaks, kept whole.")).toEqual(["One paragraph without breaks, kept whole."]);
  });

  it("derives USAJOBS suggestions with field provenance and none for other sources", () => {
    expect(suggestRequirements(usaJob, [])).toEqual([
      { field: "usajobs.QualificationSummary", excerpt: "Experience administering Linux servers.", observedAt: usaJob.lastSeenAt },
      { field: "usajobs.QualificationSummary", excerpt: "Experience with PowerShell scripting.", observedAt: usaJob.lastSeenAt },
      { field: "usajobs.Requirements", excerpt: "U.S. Citizenship required", observedAt: usaJob.lastSeenAt },
      { field: "usajobs.Requirements", excerpt: "Background investigation", observedAt: usaJob.lastSeenAt },
    ]);
    expect(suggestRequirements(greenhouseJob, [])).toEqual([]);
    expect(suggestRequirements({ ...usaJob, rawSource: undefined }, [])).toEqual([]);
  });
});

describe("3A-0 reviewed requirement store", () => {
  it("stores only user decisions, keeps the source excerpt immutable, and hides decided suggestions", async () => {
    const { file, repo } = await repository();
    expect(await repo.list(usaJob.id)).toEqual([]);
    const confirmed = await repo.create({
      jobId: usaJob.id, text: "Linux server administration", kind: "required", status: "confirmed",
      origin: { type: "source-field", field: "usajobs.QualificationSummary", excerpt: "Experience administering Linux servers." },
    }, usaJob);
    expect(confirmed.origin).toEqual({
      type: "source-field", field: "usajobs.QualificationSummary",
      excerpt: "Experience administering Linux servers.", observedAt: usaJob.lastSeenAt,
    });
    const rejected = await repo.create({
      jobId: usaJob.id, text: "Background investigation", kind: "unspecified", status: "rejected",
      origin: { type: "source-field", field: "usajobs.Requirements", excerpt: "Background investigation" },
    }, usaJob);
    const own = await repo.create({ jobId: usaJob.id, text: "Ansible", kind: "preferred", status: "confirmed", origin: { type: "user" } }, usaJob);

    const reviewed = await repo.list(usaJob.id);
    expect(reviewed.map((item) => item.id)).toEqual([confirmed.id, rejected.id, own.id]);
    expect(suggestRequirements(usaJob, reviewed).map((item) => item.excerpt)).toEqual([
      "Experience with PowerShell scripting.", "U.S. Citizenship required",
    ]);

    const edited = await repo.update({ id: confirmed.id, text: "Linux administration", status: "rejected" });
    expect(edited).toMatchObject({ text: "Linux administration", status: "rejected", origin: confirmed.origin, createdAt: confirmed.createdAt });
    expect(JSON.parse(await readFile(file, "utf8"))).toMatchObject({ schemaVersion: 1, requirements: expect.any(Array) });
  });

  it("rejects fabricated source provenance, duplicate decisions, and mismatched jobs", async () => {
    const { repo } = await repository();
    const fabricated = repo.create({
      jobId: usaJob.id, text: "Ten years of Kubernetes", kind: "required", status: "confirmed",
      origin: { type: "source-field", field: "usajobs.QualificationSummary", excerpt: "Ten years of Kubernetes" },
    }, usaJob);
    await expect(fabricated).rejects.toMatchObject({ status: 400 });
    await expect(repo.create({
      jobId: greenhouseJob.id, text: "U.S. Citizenship required", kind: "required", status: "confirmed",
      origin: { type: "source-field", field: "usajobs.Requirements", excerpt: "U.S. Citizenship required" },
    }, greenhouseJob)).rejects.toBeInstanceOf(JobRequirementError);
    await expect(repo.create({ jobId: "other", text: "X", kind: "required", status: "confirmed", origin: { type: "user" } }, usaJob))
      .rejects.toMatchObject({ status: 400 });

    const input = {
      jobId: usaJob.id, text: "Citizenship", kind: "required" as const, status: "confirmed" as const,
      origin: { type: "source-field" as const, field: "usajobs.Requirements" as const, excerpt: "U.S. Citizenship required" },
    };
    const first = await repo.create(input, usaJob);
    await expect(repo.create(input, usaJob)).rejects.toMatchObject({ status: 409, existingId: first.id });
    await expect(repo.update({ id: "00000000-0000-4000-8000-000000000000", status: "confirmed" })).rejects.toMatchObject({ status: 404 });
    expect(await repo.list(usaJob.id)).toHaveLength(1);
  });
});

describe("3A-1 requirement-to-evidence matching", () => {
  const ts = "2026-01-01T00:00:00.000Z";
  const requirement = (id: string, text: string, status: "confirmed" | "rejected" = "confirmed"): JobRequirement => ({
    id, jobId: usaJob.id, text, kind: "required", status, origin: { type: "user" }, createdAt: ts, updatedAt: ts,
  });
  const items: CareerLibraryItem[] = [
    { id: "item-linux", type: "skill", canonicalText: "Administered Linux fleet", canonicalRevisionId: "rev-1", tags: ["infrastructure"],
      skills: ["Linux"], metrics: [], evidenceIds: ["ev-1", "ev-archived", "ev-missing"], verificationStatus: "verified", createdAt: ts, updatedAt: ts },
    { id: "item-ps", type: "skill", canonicalText: "PowerShell automation", tags: [], skills: ["PowerShell"], metrics: [],
      restricted: true, verificationStatus: "unverified", createdAt: ts, updatedAt: ts },
    { id: "item-archived-only", type: "skill", canonicalText: "Ansible playbooks", tags: [], skills: ["Ansible"], metrics: [],
      evidenceIds: ["ev-archived"], verificationStatus: "self-verified", createdAt: ts, updatedAt: ts },
  ];
  const evidence: EvidenceRecord[] = [
    { schemaVersion: 1, id: "ev-1", sourceType: "document", label: "Ops runbook", verificationStatus: "verified", createdAt: ts, updatedAt: ts },
    { schemaVersion: 1, id: "ev-archived", sourceType: "document", label: "Old doc", verificationStatus: "self-verified", createdAt: ts, updatedAt: ts, archivedAt: ts },
  ];

  it("links confirmed requirements to stable evidence IDs and reports unknowns without scores", () => {
    const before = JSON.stringify({ items, evidence });
    const result = matchRequirementsToEvidence([
      requirement("r-linux", "Experience administering Linux servers"),
      requirement("r-ps", "PowerShell scripting"),
      requirement("r-ansible", "Ansible configuration management"),
      requirement("r-clearance", "Active Secret clearance"),
      requirement("r-rejected", "Linux", "rejected"),
    ], items, evidence);

    expect(result.map(({ requirementId, state }) => [requirementId, state])).toEqual([
      ["r-linux", "evidence-linked"], ["r-ps", "claim-only"], ["r-ansible", "claim-only"], ["r-clearance", "unknown"],
    ]);
    expect(result[0]?.candidates).toEqual([{
      basis: "term-overlap", itemId: "item-linux", canonicalText: "Administered Linux fleet", canonicalRevisionId: "rev-1",
      itemVerificationStatus: "verified", restricted: false, matchedTerms: [{ source: "skill", value: "Linux" }],
      evidence: [
        { evidenceId: "ev-1", label: "Ops runbook", verificationStatus: "verified", archived: false, missing: false },
        { evidenceId: "ev-archived", label: "Old doc", verificationStatus: "self-verified", archived: true, missing: false },
        { evidenceId: "ev-missing", archived: false, missing: true },
      ],
    }]);
    expect(result[1]?.candidates[0]).toMatchObject({ itemId: "item-ps", restricted: true, evidence: [] });
    expect(result[3]?.candidates).toEqual([]);
    expect(JSON.stringify(result)).not.toMatch(/score|percent/i);
    expect(JSON.stringify({ items, evidence })).toBe(before);
  });
});
