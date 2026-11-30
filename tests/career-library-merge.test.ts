import { describe, expect, it } from "vitest";
import {
  mergeCareerLibraryItems,
  mergeCareerLibraryStore,
} from "../lib/career-library/merge";
import { reconcileCareerLibraryItems } from "../lib/career-library/merge";
import type { CareerLibraryItem } from "../lib/resume/model";

const item = (id: string, canonicalText: string): CareerLibraryItem => ({
  id,
  type: "skill",
  canonicalText,
  tags: [],
  skills: [],
  metrics: [],
  verificationStatus: "unverified",
  createdAt: "2026-01-02T03:04:05.000Z",
  updatedAt: "2026-01-02T03:04:05.000Z",
});

describe("revision-aware Career Library reconciliation", () => {
  it("applies Markdown edits against their exported revision", () => {
    const original = item("same-id", "Original");
    const result = reconcileCareerLibraryItems(
      [original],
      [{ ...original, canonicalText: "Edited in Markdown" }],
      "2026-03-04T05:06:07.000Z",
    );

    expect(result.updated).toBe(1);
    expect(result.items[0]).toMatchObject({
      canonicalText: "Edited in Markdown",
      createdAt: original.createdAt,
      updatedAt: "2026-03-04T05:06:07.000Z",
    });
  });

  it("rejects stale Markdown edits instead of overwriting newer UI changes", () => {
    const current = {
      ...item("same-id", "UI edit"),
      updatedAt: "2026-02-04T03:04:05.000Z",
    };
    const stale = item("same-id", "Stale Markdown edit");
    const result = reconcileCareerLibraryItems([current], [stale]);

    expect(result.conflicts).toBe(1);
    expect(result.items[0]).toEqual(current);
  });
});

describe("Career Library import merging", () => {
  it("adds new IDs and never overwrites canonical items with matching IDs", () => {
    const existing = [item("stable-id", "Original canonical fact")];
    const result = mergeCareerLibraryItems(existing, [
      item("stable-id", "Conflicting imported text"),
      item("new-id", "New canonical fact"),
    ]);

    expect(result).toEqual({
      items: [
        existing[0],
        item("new-id", "New canonical fact"),
      ],
      added: 1,
      skipped: 1,
    });

    expect(result.items[0]?.canonicalText).toBe("Original canonical fact");
  });

  it("skips duplicate IDs within one imported document", () => {
    const result = mergeCareerLibraryItems([], [
      item("same-id", "First"),
      item("same-id", "Second"),
    ]);
    expect(result.added).toBe(1);
    expect(result.skipped).toBe(1);
    expect(result.items[0]?.canonicalText).toBe("First");
  });
});

describe("Evidence and Artifact Reference imports", () => {
  it("adds artifacts by stable ID and protects conflicting current records", () => {
    const currentArtifact = {
      schemaVersion: 1 as const,
      id: "artifact-1",
      kind: "document" as const,
      label: "Current label",
      careerLibraryItemIds: ["claim-1"],
      evidenceIds: [],
      createdAt: "2026-01-02T03:04:05.000Z",
      updatedAt: "2026-01-02T03:04:05.000Z",
    };
    const incomingArtifact = { ...currentArtifact, label: "Imported conflict" };
    const addedArtifact = {
      ...currentArtifact,
      id: "artifact-2",
      label: "Imported artifact",
    };
    const store = (artifactReferences: typeof currentArtifact[]) => ({
      version: 3 as const,
      items: [],
      evidenceRecords: [],
      artifactReferences,
    });

    const result = mergeCareerLibraryStore(
      store([currentArtifact]),
      store([incomingArtifact, addedArtifact]),
    );

    expect(result.artifactAdded).toBe(1);
    expect(result.artifactConflicts).toBe(1);
    expect(result.store.artifactReferences).toEqual([
      currentArtifact,
      addedArtifact,
    ]);
  });

  it("keeps approved wording immutable and turns imported edits into proposals", () => {
    const approvedAt = "2026-02-01T00:00:00.000Z";
    const current = {
      ...item("variant-owner", "Canonical"),
      variants: [{
        id: "approved-variant",
        text: "Approved wording",
        status: "approved" as const,
        evidenceIds: ["evidence-1"],
        approvedAt,
        approvedBy: "local-user",
        createdAt: approvedAt,
      }],
    };
    const imported = {
      ...current,
      variants: [{
        ...current.variants[0]!,
        text: "Edited approved wording",
        evidenceIds: ["evidence-2"],
      }],
    };
    const result = reconcileCareerLibraryItems(
      [current],
      [imported],
      "2026-03-01T00:00:00.000Z",
    );
    const variants = result.items[0]?.variants ?? [];

    expect(variants).toContainEqual(current.variants[0]);
    expect(variants).toContainEqual(expect.objectContaining({
      text: "Edited approved wording",
      status: "proposed",
      evidenceIds: ["evidence-2"],
      approvedAt: undefined,
      approvedBy: undefined,
      createdAt: "2026-03-01T00:00:00.000Z",
    }));
  });
});
