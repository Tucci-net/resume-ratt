import { describe, expect, it } from "vitest";
import {
  findUnresolvedEvidence,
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
      version: 2 as const,
      items: [{ ...item("claim-3"), evidenceIds: ["missing-record"] }],
      evidenceRecords: [],
    };

    const parsed = parseCareerLibraryStore(serializeCareerLibraryStore(store));

    expect(parsed.store.items[0]?.evidenceIds).toEqual(["missing-record"]);
    expect(parsed.warnings).toEqual([
      'Evidence Record "missing-record" is referenced but missing.',
    ]);
    expect(findUnresolvedEvidence(parsed.store.items, [])).toEqual(parsed.warnings);
  });

  it("preserves malformed storage for recovery instead of replacing it", () => {
    expect(() => parseCareerLibraryStore("{")).toThrow("Original data was preserved");
  });
});
