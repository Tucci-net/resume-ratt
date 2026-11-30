import { describe, expect, it } from "vitest";
import { createResumeSnapshot } from "../lib/resume/lifecycle";
import {
  createInitialResumeDraftStore,
  serializeResumeDraftStore,
} from "../lib/resume/persistence";
import { serializeLocalWorkspaceBackup } from "../lib/workspace-backup";
import type { CareerLibraryStore } from "../lib/resume/model";

const createdAt = "2026-01-02T03:04:05.000Z";

describe("local workspace backup", () => {
  it("exports all declared browser data without mutating its sources", () => {
    const careerLibrary: CareerLibraryStore = {
      version: 3,
      items: [
        {
          id: "claim-1",
          type: "experience",
          canonicalText: "Improved service reliability.",
          tags: [],
          skills: ["operations"],
          metrics: [],
          variants: [
            {
              id: "variant-1",
              text: "Improved platform reliability.",
              status: "approved",
              evidenceIds: ["evidence-1"],
              approvedAt: createdAt,
              approvedBy: "local-user",
              createdAt,
            },
          ],
          evidenceIds: ["evidence-1"],
          verificationStatus: "verified",
          createdAt,
          updatedAt: createdAt,
        },
      ],
      evidenceRecords: [
        {
          schemaVersion: 1,
          id: "evidence-1",
          sourceType: "document",
          label: "Performance review",
          verificationStatus: "verified",
          createdAt,
          updatedAt: createdAt,
        },
      ],
      artifactReferences: [
        {
          schemaVersion: 1,
          id: "artifact-1",
          kind: "document",
          label: "Performance review",
          careerLibraryItemIds: ["claim-1"],
          evidenceIds: ["evidence-1"],
          createdAt,
          updatedAt: createdAt,
        },
      ],
    };
    const draftStore = createInitialResumeDraftStore();
    draftStore.drafts[0]!.resume.name = "Morgan Lee";
    const snapshot = createResumeSnapshot(
      draftStore.drafts[0]!,
      careerLibrary.items,
      "application-1",
      createdAt,
      "snapshot-1",
      careerLibrary.artifactReferences,
    );
    draftStore.snapshots = [snapshot];
    const careerLibraryBefore = structuredClone(careerLibrary);
    const draftStoreBefore = serializeResumeDraftStore(draftStore);

    const backup = JSON.parse(
      serializeLocalWorkspaceBackup(careerLibrary, draftStore, createdAt),
    ) as {
      format: string;
      version: number;
      exportedAt: string;
      warnings: string[];
      scope: { includes: string[]; excludes: string[] };
      data: {
        careerLibrary: CareerLibraryStore;
        resumeDrafts: ReturnType<typeof createInitialResumeDraftStore>;
      };
    };

    expect(backup).toMatchObject({
      format: "resume-ratt-local-workspace",
      version: 1,
      exportedAt: createdAt,
    });
    expect(backup.warnings).toEqual([]);
    expect(backup.data.careerLibrary).toEqual(careerLibrary);
    expect(backup.data.resumeDrafts.snapshots.map((entry) => entry.id)).toEqual([
      "snapshot-1",
    ]);
    expect(backup.data.resumeDrafts.drafts[0]?.resume.name).toBe("Morgan Lee");
    expect(backup.scope.includes).toEqual(
      expect.arrayContaining([
        "career-library",
        "evidence-records",
        "wording-variants",
        "artifact-references",
        "working-drafts",
        "submitted-snapshots",
      ]),
    );
    expect(backup.scope.excludes).toEqual(
      expect.arrayContaining([
        "career-profile",
        "search-preferences",
        "job-discovery",
        "uploaded-font-files",
        "credentials",
      ]),
    );
    expect(careerLibrary).toEqual(careerLibraryBefore);
    expect(serializeResumeDraftStore(draftStore)).toBe(draftStoreBefore);
    expect(backup.data).not.toHaveProperty("careerProfile");
    expect(backup.data).not.toHaveProperty("searchPreferences");
    expect(backup.data).not.toHaveProperty("jobDiscovery");
  });

  it("preserves unresolved relationship warnings in the archive manifest", () => {
    const backup = JSON.parse(
      serializeLocalWorkspaceBackup(
        {
          version: 3,
          items: [],
          evidenceRecords: [],
          artifactReferences: [
            {
              schemaVersion: 1,
              id: "artifact-unresolved",
              kind: "document",
              label: "Missing claim reference",
              careerLibraryItemIds: ["missing-claim"],
              evidenceIds: [],
              createdAt,
              updatedAt: createdAt,
            },
          ],
        },
        createInitialResumeDraftStore(),
        createdAt,
      ),
    ) as { warnings: string[] };

    expect(backup.warnings).toContain(
      'Artifact "artifact-unresolved" references missing Career Library item "missing-claim".',
    );
  });

  it("surfaces invalid draft data instead of creating an incomplete backup", () => {
    const drafts = createInitialResumeDraftStore();
    drafts.drafts[0]!.name = "";

    expect(() =>
      serializeLocalWorkspaceBackup(
        { version: 3, items: [], evidenceRecords: [], artifactReferences: [] },
        drafts,
        createdAt,
      ),
    ).toThrow("Drafts could not be saved");
  });
});
