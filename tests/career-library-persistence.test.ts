import { describe, expect, it } from "vitest";
import {
  findUnresolvedEvidence,
  findUnresolvedReferences,
  migrateLegacyEvidence,
  parseCareerLibraryStore,
  serializeCareerLibraryStore,
} from "../lib/career-library/persistence";
import type { CareerLibraryItem } from "../lib/resume/model";

const item = (id: string, source?: string): CareerLibraryItem => ({
  id,
  type: "accomplishment",
  canonicalText: "Improved platform reliability.",
  tags: [],
  skills: [],
  metrics: [],
  ...(source ? { source } : {}),
  verificationStatus: "self-verified",
  createdAt: "2026-01-02T03:04:05.000Z",
  updatedAt: "2026-02-03T04:05:06.000Z",
});

describe("Career Library persistence migration", () => {
  it("migrates legacy source text into explicitly legacy-derived evidence", () => {
    const legacy = JSON.stringify({ version: 1, items: [item("claim-1", "Performance review")] });

    const parsed = parseCareerLibraryStore(legacy);

    expect(parsed.migrated).toBe(true);
    expect(parsed.store.items[0]).toMatchObject({
      id: "claim-1",
      source: "Performance review",
      verificationStatus: "self-verified",
      evidenceIds: ["legacy-source-claim-1"],
    });
    expect(parsed.store.evidenceRecords[0]).toMatchObject({
      id: "legacy-source-claim-1",
      sourceType: "legacy-source",
      label: "Performance review",
      verificationStatus: "legacy-derived",
    });
  });

  it("does not fabricate evidence for legacy items without source text", () => {
    const parsed = parseCareerLibraryStore(
      JSON.stringify({ version: 1, items: [item("claim-2")] }),
    );

    expect(parsed.store.evidenceRecords).toEqual([]);
    expect(parsed.store.items[0]?.evidenceIds).toBeUndefined();
  });

  it("migrates version 2 stores to version 3 without rewriting evidence records", () => {
    const evidenceRecord = {
      schemaVersion: 1 as const,
      id: "evidence-2",
      sourceType: "document" as const,
      label: "Performance review",
      verificationStatus: "legacy-derived" as const,
      createdAt: "2026-01-02T03:04:05.000Z",
      updatedAt: "2026-02-03T04:05:06.000Z",
    };
    const parsed = parseCareerLibraryStore(
      JSON.stringify({
        version: 2,
        items: [{ ...item("claim-2b"), evidenceIds: [evidenceRecord.id] }],
        evidenceRecords: [evidenceRecord],
      }),
    );

    expect(parsed.migrated).toBe(true);
    expect(parsed.store.version).toBe(3);
    expect(parsed.store.evidenceRecords).toEqual([evidenceRecord]);
    expect(parsed.store.artifactReferences).toEqual([]);
  });

  it("does not duplicate a matching source already linked to a record", () => {
    const record = {
      schemaVersion: 1 as const,
      id: "evidence-1",
      sourceType: "document" as const,
      label: "Performance review",
      verificationStatus: "verified" as const,
      createdAt: "2026-01-02T03:04:05.000Z",
      updatedAt: "2026-02-03T04:05:06.000Z",
    };

    const migrated = migrateLegacyEvidence(
      [{ ...item("claim-4", "Performance review"), evidenceIds: [record.id] }],
      [record],
    );

    expect(migrated.items[0]?.evidenceIds).toEqual([record.id]);
    expect(migrated.evidenceRecords).toEqual([record]);
  });

  it("preserves unresolved evidence IDs and reports them", () => {
    const store = {
      version: 3 as const,
      items: [{ ...item("claim-3"), evidenceIds: ["missing-record"] }],
      evidenceRecords: [],
      artifactReferences: [],
    };

    const parsed = parseCareerLibraryStore(serializeCareerLibraryStore(store));

    expect(parsed.store.items[0]?.evidenceIds).toEqual(["missing-record"]);
    expect(parsed.warnings).toEqual([
      'Evidence Record "missing-record" is referenced but missing.',
    ]);
    expect(findUnresolvedEvidence(parsed.store.items, [])).toEqual(parsed.warnings);
  });

  it("reports unresolved artifact claim and evidence relationships without deleting them", () => {
    const artifact = {
      schemaVersion: 1 as const,
      id: "artifact-missing-links",
      kind: "document" as const,
      label: "Unresolved supporting document",
      careerLibraryItemIds: ["missing-claim"],
      evidenceIds: ["missing-evidence"],
      createdAt: "2026-01-02T03:04:05.000Z",
      updatedAt: "2026-02-03T04:05:06.000Z",
    };
    const warnings = findUnresolvedReferences([], [], [artifact]);

    expect(warnings).toEqual([
      'Artifact "artifact-missing-links" references missing Evidence Record "missing-evidence".',
      'Artifact "artifact-missing-links" references missing Career Library item "missing-claim".',
    ]);
  });

  it("preserves malformed storage for recovery instead of replacing it", () => {
    expect(() => parseCareerLibraryStore("{")).toThrow("Original data was preserved");
  });
});
