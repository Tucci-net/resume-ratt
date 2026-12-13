import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { createResumeSnapshot } from "../lib/resume/lifecycle";
import { parseResumeJson } from "../lib/resume/import";
import {
  createInitialResumeDraftStore,
  createResumeDraft,
  RESUME_DRAFT_STORAGE_KEY,
  serializeResumeDraftStore,
} from "../lib/resume/persistence";
import {
  applyLocalWorkspaceRestore,
  createLocalWorkspaceRestorePlan,
  parseLocalWorkspaceBackup,
  readLocalWorkspaceForRestore,
  serializeLocalWorkspaceBackup,
} from "../lib/workspace-backup";
import type { CareerLibraryItem, CareerLibraryStore } from "../lib/resume/model";
import { CAREER_LIBRARY_STORAGE_KEY } from "../lib/career-library/persistence";

const createdAt = "2026-01-02T03:04:05.000Z";

describe("local workspace backup", () => {
  it("round-trips native structured content and replaces an untouched starter", () => {
    const raw = readFileSync(path.join(process.cwd(), "tests", "fixtures", "native-workspace-v1.json"), "utf8");
    const before = JSON.parse(raw);
    const imported = parseLocalWorkspaceBackup(raw);
    const resume = imported.resumeDrafts.drafts[0]!.resume;
    expect(resume.certifications[0]).toEqual({
      id: "certification-internal-id", name: "", issuer: "", issueDate: "",
      expirationDate: "", credentialId: "", credentialUrl: "",
    });
    expect(resume.experience[0]?.accomplishments).toEqual(["First achievement", "Second achievement"]);
    expect(resume.education[0]?.fieldOfStudy).toBe("Computing");
    expect(resume.projects[0]?.description).toBe("Description");
    expect(resume.skills).toBe("TypeScript, testing\nAutomation");
    const current = createInitialResumeDraftStore();
    const plan = createLocalWorkspaceRestorePlan(
      { version: 3, items: [], evidenceRecords: [], artifactReferences: [] },
      current, imported, { careerLibraryRaw: null, resumeDraftsRaw: null },
    );
    const exported = JSON.parse(serializeLocalWorkspaceBackup(plan.careerLibrary, plan.resumeDrafts, before.exportedAt));
    expect(exported).toEqual(before);
    expect(JSON.parse(raw)).toEqual(before);
  });

  it("rejects unknown native fields and duplicate item IDs with actionable errors", () => {
    const raw = readFileSync(path.join(process.cwd(), "tests", "fixtures", "native-workspace-v1.json"), "utf8");
    const unknown = JSON.parse(raw);
    unknown.data.resumeDrafts.drafts[0].resume.certifications[0].unsupported = "not silently discarded";
    expect(() => parseLocalWorkspaceBackup(JSON.stringify(unknown))).toThrow(/unsupported/);
    const duplicate = JSON.parse(raw);
    duplicate.data.resumeDrafts.drafts[0].resume.certifications.push({ ...duplicate.data.resumeDrafts.drafts[0].resume.certifications[0] });
    expect(() => parseLocalWorkspaceBackup(JSON.stringify(duplicate))).toThrow(/duplicate.*id/i);
    const invalidActive = JSON.parse(raw);
    invalidActive.data.resumeDrafts.activeDraftId = "missing";
    expect(() => parseLocalWorkspaceBackup(JSON.stringify(invalidActive))).toThrow(/missing active draft/i);
  });

  it("preserves structured submitted snapshot content and rejects duplicate snapshot entry IDs", () => {
    const raw = readFileSync(path.join(process.cwd(), "tests", "fixtures", "native-workspace-v1.json"), "utf8");
    const imported = parseLocalWorkspaceBackup(raw);
    const snapshot = createResumeSnapshot(imported.resumeDrafts.drafts[0]!, [], "example", createdAt, "snapshot-example");
    const withSnapshot = { ...imported.resumeDrafts, snapshots: [snapshot] };
    const exported = serializeLocalWorkspaceBackup(imported.careerLibrary, withSnapshot, createdAt);
    const parsed = parseLocalWorkspaceBackup(exported);
    expect(parsed.resumeDrafts.snapshots[0]?.content).toEqual(imported.resumeDrafts.drafts[0]?.resume);
    expect(parsed.resumeDrafts.snapshots[0]?.sections).toEqual(snapshot.sections);
    const invalid = JSON.parse(exported);
    invalid.data.resumeDrafts.snapshots[0].content.certifications.push(
      { ...invalid.data.resumeDrafts.snapshots[0].content.certifications[0] },
    );
    expect(() => parseLocalWorkspaceBackup(JSON.stringify(invalid))).toThrow(/duplicate.*id/i);
  });

  it("uses the established draft migration for version 1 native workspace data", () => {
    const raw = readFileSync(path.join(process.cwd(), "tests", "fixtures", "native-workspace-v1.json"), "utf8");
    const backup = JSON.parse(raw);
    backup.data.resumeDrafts.version = 1;
    delete backup.data.resumeDrafts.snapshots;
    delete backup.data.resumeDrafts.drafts[0].revision;
    delete backup.data.resumeDrafts.drafts[0].resume.careerLibraryReferences;
    const imported = parseLocalWorkspaceBackup(JSON.stringify(backup));
    expect(imported.resumeDrafts.version).toBe(4);
    expect(imported.resumeDrafts.drafts[0]?.resume.certifications[0]?.name).toBe("");
    expect(imported.resumeDrafts.drafts[0]?.resume.careerLibraryReferences).toEqual([]);
  });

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
    const drafts = createInitialResumeDraftStore();
    drafts.drafts[0]!.design.fontFamily = "uploaded-font-from-another-session";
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
        drafts,
        createdAt,
      ),
    ) as { warnings: string[] };

    expect(backup.warnings).toContain(
      'Artifact "artifact-unresolved" references missing Career Library item "missing-claim".',
    );
    expect(backup.warnings.join("\n")).toContain("uploaded or unavailable font");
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

  it("rejects malformed, future-version, and unsupported-scope archives", () => {
    expect(() => parseLocalWorkspaceBackup("{")).toThrow("not valid JSON");
    expect(() =>
      parseLocalWorkspaceBackup(
        JSON.stringify({ format: "resume-ratt-local-workspace", version: 2 }),
      ),
    ).toThrow("unsupported version");

    const backup = JSON.parse(
      serializeLocalWorkspaceBackup(
        { version: 3, items: [], evidenceRecords: [], artifactReferences: [] },
        createInitialResumeDraftStore(),
        createdAt,
      ),
    );
    backup.scope.includes = ["career-library"];
    expect(() => parseLocalWorkspaceBackup(JSON.stringify(backup))).toThrow(
      "unsupported data scope",
    );

    const malformed = JSON.parse(
      serializeLocalWorkspaceBackup(
        { version: 3, items: [], evidenceRecords: [], artifactReferences: [] },
        createInitialResumeDraftStore(),
        createdAt,
      ),
    );
    malformed.data.resumeDrafts.drafts[0].name = "";
    expect(() => parseLocalWorkspaceBackup(JSON.stringify(malformed))).toThrow(
      "Saved drafts are malformed",
    );
  });

  it("restores only missing IDs and preserves conflicting records and snapshots", () => {
    const currentItem = makeItem("claim-1", "Current wording");
    const importedItem = makeItem("claim-1", "Imported wording");
    const addedItem = makeItem("claim-2", "New evidence");
    const currentLibrary: CareerLibraryStore = {
      version: 3,
      items: [currentItem],
      evidenceRecords: [],
      artifactReferences: [],
    };
    const importedLibrary: CareerLibraryStore = {
      version: 3,
      items: [importedItem, addedItem],
      evidenceRecords: [
        {
          schemaVersion: 1,
          id: "evidence-1",
          sourceType: "document",
          label: "Imported evidence conflict",
          verificationStatus: "verified",
          createdAt,
          updatedAt: createdAt,
        },
        {
          schemaVersion: 1,
          id: "evidence-2",
          sourceType: "document",
          label: "New evidence",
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
          label: "Imported artifact conflict",
          careerLibraryItemIds: ["claim-1"],
          evidenceIds: ["evidence-1"],
          createdAt,
          updatedAt: createdAt,
        },
        {
          schemaVersion: 1,
          id: "artifact-2",
          kind: "document",
          label: "New artifact",
          careerLibraryItemIds: ["claim-2"],
          evidenceIds: ["evidence-2"],
          createdAt,
          updatedAt: createdAt,
        },
      ],
    };
    const currentLibraryWithRelations: CareerLibraryStore = {
      ...currentLibrary,
      evidenceRecords: [
        {
          schemaVersion: 1,
          id: "evidence-1",
          sourceType: "document",
          label: "Current evidence",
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
          label: "Current artifact",
          careerLibraryItemIds: ["claim-1"],
          evidenceIds: ["evidence-1"],
          createdAt,
          updatedAt: createdAt,
        },
      ],
    };
    const currentDrafts = createInitialResumeDraftStore();
    currentDrafts.drafts[0]!.resume.name = "Current draft";
    currentDrafts.snapshots = [
      createResumeSnapshot(
        currentDrafts.drafts[0]!,
        [currentItem],
        "current-application",
        createdAt,
        "snapshot-conflict",
      ),
    ];
    const importedDrafts = createInitialResumeDraftStore();
    importedDrafts.drafts[0]!.resume.name = "Imported draft";
    const extraDraft = createResumeDraft("Imported second draft", "draft-2", createdAt);
    importedDrafts.drafts.push(extraDraft);
    importedDrafts.activeDraftId = extraDraft.id;
    importedDrafts.snapshots = [
      createResumeSnapshot(
        importedDrafts.drafts[0]!,
        [importedItem],
        "imported-application",
        createdAt,
        "snapshot-conflict",
      ),
      createResumeSnapshot(
        extraDraft,
        [addedItem],
        "new-application",
        createdAt,
        "snapshot-2",
      ),
    ];
    const imported = parseLocalWorkspaceBackup(
      serializeLocalWorkspaceBackup(importedLibrary, importedDrafts, createdAt),
    );

    const plan = createLocalWorkspaceRestorePlan(
      currentLibraryWithRelations,
      currentDrafts,
      imported,
      { careerLibraryRaw: null, resumeDraftsRaw: null },
    );

    expect(plan.careerLibrary.items).toEqual([currentItem, addedItem]);
    expect(plan.careerLibrary.evidenceRecords[0]?.label).toBe("Current evidence");
    expect(plan.careerLibrary.evidenceRecords.map((record) => record.id)).toEqual([
      "evidence-1",
      "evidence-2",
    ]);
    expect(plan.careerLibrary.artifactReferences[0]?.label).toBe("Current artifact");
    expect(plan.careerLibrary.artifactReferences.map((artifact) => artifact.id)).toEqual([
      "artifact-1",
      "artifact-2",
    ]);
    expect(plan.resumeDrafts.drafts[0]?.resume.name).toBe("Current draft");
    expect(plan.resumeDrafts.drafts.map((draft) => draft.id)).toEqual([
      "default-resume",
      "draft-2",
    ]);
    expect(plan.resumeDrafts.activeDraftId).toBe("default-resume");
    expect(plan.resumeDrafts.snapshots.map((snapshot) => snapshot.id)).toEqual([
      "snapshot-conflict",
      "snapshot-2",
    ]);
    expect(plan.resumeDrafts.snapshots[0]?.targetApplicationId).toBe(
      "current-application",
    );
    expect(plan.counts).toMatchObject({
      itemsAdded: 1,
      evidenceAdded: 1,
      artifactsAdded: 1,
      draftsAdded: 1,
      snapshotsAdded: 1,
      conflicts: 5,
    });
    expect(plan.conflicts).toEqual(
      expect.arrayContaining([
        'Career Library item "claim-1" already exists; the current record was kept.',
        'Evidence Record "evidence-1" already exists; the current record was kept.',
        'Artifact Reference "artifact-1" already exists; the current record was kept.',
        'Working Draft "default-resume" already exists; the current record was kept and the imported draft was NOT restored.',
        'Submitted Snapshot "snapshot-conflict" already exists; the current record was kept.',
      ]),
    );
  });

  it("restores archived content over only the untouched initial draft", () => {
    const currentDrafts = createInitialResumeDraftStore();
    const importedDrafts = createInitialResumeDraftStore();
    importedDrafts.drafts[0]!.resume.name = "Morgan Lee";
    const imported = parseLocalWorkspaceBackup(
      serializeLocalWorkspaceBackup(
        { version: 3, items: [], evidenceRecords: [], artifactReferences: [] },
        importedDrafts,
        createdAt,
      ),
    );

    const plan = createLocalWorkspaceRestorePlan(
      { version: 3, items: [], evidenceRecords: [], artifactReferences: [] },
      currentDrafts,
      imported,
      { careerLibraryRaw: null, resumeDraftsRaw: null },
    );

    expect(plan.resumeDrafts.drafts[0]?.resume.name).toBe("Morgan Lee");
    expect(plan.counts.draftsAdded).toBe(1);
    expect(plan.counts.conflicts).toBe(0);
    expect(plan.resumeDrafts.activeDraftId).toBe("default-resume");
  });

  it("rejects stale previews and rolls back a failed multi-key write", () => {
    const values = new Map<string, string>();
    let failDraftWrite = true;
    const storage: Pick<Storage, "getItem" | "setItem" | "removeItem"> = {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => {
        if (key === RESUME_DRAFT_STORAGE_KEY && failDraftWrite) {
          failDraftWrite = false;
          throw new Error("simulated quota failure");
        }
        values.set(key, value);
      },
      removeItem: (key) => {
        values.delete(key);
      },
    };
    const current = readLocalWorkspaceForRestore(storage);
    const imported = parseLocalWorkspaceBackup(
      serializeLocalWorkspaceBackup(
        {
          version: 3,
          items: [makeItem("claim-restore", "Restored claim")],
          evidenceRecords: [],
          artifactReferences: [],
        },
        createInitialResumeDraftStore(),
        createdAt,
      ),
    );
    const plan = createLocalWorkspaceRestorePlan(
      current.careerLibrary,
      current.resumeDrafts,
      imported,
      current.baseline,
    );

    expect(() => applyLocalWorkspaceRestore(storage, plan)).toThrow(
      "saved data was restored",
    );
    expect(values.has(CAREER_LIBRARY_STORAGE_KEY)).toBe(false);
    expect(values.has(RESUME_DRAFT_STORAGE_KEY)).toBe(false);

    const stalePlan = createLocalWorkspaceRestorePlan(
      current.careerLibrary,
      current.resumeDrafts,
      imported,
      current.baseline,
    );
    values.set(CAREER_LIBRARY_STORAGE_KEY, "changed after preview");
    expect(() => applyLocalWorkspaceRestore(storage, stalePlan)).toThrow(
      "changed after the restore preview",
    );
    expect(values.get(CAREER_LIBRARY_STORAGE_KEY)).toBe("changed after preview");
  });

  it("reports when a failed restore cannot fully roll back", () => {
    const values = new Map<string, string>();
    const storage: Pick<Storage, "getItem" | "setItem" | "removeItem"> = {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => {
        if (key === RESUME_DRAFT_STORAGE_KEY) {
          throw new Error("simulated quota failure");
        }
        values.set(key, value);
      },
      removeItem: () => {
        throw new Error("simulated rollback failure");
      },
    };
    const current = readLocalWorkspaceForRestore(storage);
    const imported = parseLocalWorkspaceBackup(
      serializeLocalWorkspaceBackup(
        { version: 3, items: [], evidenceRecords: [], artifactReferences: [] },
        createInitialResumeDraftStore(),
        createdAt,
      ),
    );
    const plan = createLocalWorkspaceRestorePlan(
      current.careerLibrary,
      current.resumeDrafts,
      imported,
      current.baseline,
    );

    expect(() => applyLocalWorkspaceRestore(storage, plan)).toThrow(
      "rollback could not restore",
    );
    expect(values.has(CAREER_LIBRARY_STORAGE_KEY)).toBe(true);
  });

  describe("restore of an archive whose draft ID collides with a corrupted local draft", () => {
    const emptyLibrary: CareerLibraryStore = { version: 3, items: [], evidenceRecords: [], artifactReferences: [] };

    function buildArchive() {
      const raw = readFileSync(path.join(process.cwd(), "tests", "fixtures", "native-workspace-v1.json"), "utf8");
      const archive = JSON.parse(raw);
      const draft = archive.data.resumeDrafts.drafts[0];
      archive.data.resumeDrafts.activeDraftId = "default-resume";
      draft.id = "default-resume";
      draft.resume.careerLibraryReferences = [{
        libraryItemId: "experience-id", type: "experience", section: "experience",
        relationship: "reference", resumeText: "Engineer — Example", evidenceIds: [],
      }];
      const parsed = parseLocalWorkspaceBackup(JSON.stringify(archive));
      const snapshot = createResumeSnapshot(
        parsed.resumeDrafts.drafts[0]!,
        [makeItem("experience-id", "Engineer — Example")],
        "example", createdAt, "snapshot-1",
      );
      return { archive, snapshot };
    }

    function corruptedLocalStore() {
      const store = createInitialResumeDraftStore();
      const local = store.drafts[0]!;
      return {
        ...store,
        drafts: [{
          ...local,
          id: "default-resume",
          name: "Corrupted local",
          resume: {
            ...local.resume,
            experience: [{
              id: "e9d2ce06", employer: "", jobTitle: "id: e9d2ce06", location: "",
              startDate: "", endDate: "", currentRole: false, accomplishments: [],
            }],
          },
        }],
        activeDraftId: "default-resume",
      };
    }

    function plan(options?: Parameters<typeof createLocalWorkspaceRestorePlan>[4]) {
      const { archive, snapshot } = buildArchive();
      const imported = parseLocalWorkspaceBackup(serializeLocalWorkspaceBackup(
        emptyLibrary,
        { ...parseLocalWorkspaceBackup(JSON.stringify(archive)).resumeDrafts, snapshots: [snapshot] },
        createdAt,
      ));
      const local = corruptedLocalStore();
      return {
        imported,
        local,
        plan: createLocalWorkspaceRestorePlan(emptyLibrary, local, imported, { careerLibraryRaw: null, resumeDraftsRaw: null }, options),
      };
    }

    it("archive export documents missing Career Library referents instead of claiming completeness", () => {
      const { archive, snapshot } = buildArchive();
      const parsed = parseLocalWorkspaceBackup(JSON.stringify(archive));
      const exported = JSON.parse(serializeLocalWorkspaceBackup(emptyLibrary, { ...parsed.resumeDrafts, snapshots: [snapshot] }, createdAt)) as { warnings: string[] };
      expect(exported.warnings).toEqual(expect.arrayContaining([
        'Working Draft "default-resume" references missing Career Library item "experience-id".',
        'Submitted Snapshot "snapshot-1" references missing Career Library item "experience-id".',
      ]));
    });

    it("reports the collision as skipped, keeps the local draft and active selection, and never overwrites", () => {
      const { plan: result, local, imported } = plan();
      expect(result.counts).toMatchObject({ itemsAdded: 0, draftsAdded: 0, snapshotsAdded: 1, conflicts: 1, draftsImportedAsNew: 0 });
      expect(result.skippedDrafts).toEqual([{ id: "default-resume", name: "Example draft" }]);
      expect(result.conflicts[0]).toContain("NOT restored");
      expect(result.resumeDrafts.activeDraftId).toBe("default-resume");
      expect(result.resumeDrafts.drafts).toEqual(local.drafts);
      expect(result.missingReferents.join("\n")).toContain('Submitted Snapshot "snapshot-1" references missing Career Library item "experience-id"');
      expect(imported.resumeDrafts.drafts[0]!.resume.experience[0]).toMatchObject({ employer: "Example", jobTitle: "Engineer" });
    });

    it("imports the valid draft under a new ID only with explicit approval and keeps semantic fields", () => {
      const { plan: result, local } = plan({ importConflictingDraftsAsNew: ["default-resume"] });
      expect(result.counts).toMatchObject({ draftsAdded: 1, draftsImportedAsNew: 1, conflicts: 0 });
      expect(result.skippedDrafts).toEqual([]);
      expect(result.resumeDrafts.activeDraftId).toBe("default-resume");
      expect(result.resumeDrafts.drafts[0]).toEqual(local.drafts[0]);
      const added = result.resumeDrafts.drafts[1]!;
      expect(added).toMatchObject({ id: "default-resume-imported", name: "Example draft (imported)" });
      expect(added.resume.experience[0]).toMatchObject({ id: "experience-id", employer: "Example", jobTitle: "Engineer" });
      for (const entry of [...added.resume.experience, ...added.resume.education, ...added.resume.projects, ...added.resume.certifications]) {
        expect(Object.entries(entry).filter(([key, value]) => key !== "id" && value === entry.id)).toEqual([]);
      }
    });

    it("flags flattened serialized Career Library records on export and restore", () => {
      const flattened = makeItem("flat-1", "id: e9d2ce06-85be-4a75-a0b7-5068b6c3bad0\nemployer: Example");
      const library: CareerLibraryStore = { ...emptyLibrary, items: [flattened] };
      const exported = JSON.parse(serializeLocalWorkspaceBackup(library, createInitialResumeDraftStore(), createdAt)) as { warnings: string[] };
      expect(exported.warnings.join("\n")).toContain("flattened serialized record");
    });
  });
});

describe("generic JSON résumé import", () => {
  it("never turns internal IDs into Career Library text", () => {
    const candidates = parseResumeJson(JSON.stringify({
      experience: [{ id: "e9d2ce06-85be-4a75-a0b7-5068b6c3bad0", employer: "Example", jobTitle: "Engineer" }],
    }));
    expect(candidates.map((candidate) => candidate.text).join("\n")).not.toMatch(/e9d2ce06|\bid:/i);
    expect(candidates[0]!.text).toContain("employer: Example");
  });

  it("rejects native workspace and presentation JSON rather than flattening it", () => {
    for (const format of ["resume-ratt-local-workspace", "resume-ratt-resume"]) {
      expect(() => parseResumeJson(JSON.stringify({ format, version: 1, content: { experience: [{ id: "x", employer: "E" }] } }))).toThrow();
    }
  });
});

function makeItem(id: string, canonicalText: string): CareerLibraryItem {
  return {
    id,
    type: "experience",
    canonicalText,
    tags: [],
    skills: [],
    metrics: [],
    verificationStatus: "unverified",
    createdAt,
    updatedAt: createdAt,
  };
}
