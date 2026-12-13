import {
  CAREER_LIBRARY_STORAGE_KEY,
  findUnresolvedReferences,
  parseCareerLibraryStore,
  serializeCareerLibraryStore,
} from "./career-library/persistence";
import {
  createInitialResumeDraftStore,
  parseResumeDraftStore,
  RESUME_DRAFT_STORAGE_KEY,
  serializeResumeDraftStore,
} from "./resume/persistence";
import { z } from "zod";
import type { CareerLibraryStore, ResumeSnapshot } from "./resume/model";
import type { ResumeDraftStore } from "./resume/persistence";

export const LOCAL_WORKSPACE_BACKUP_FORMAT = "resume-ratt-local-workspace";
export const LOCAL_WORKSPACE_BACKUP_VERSION = 1;

const INCLUDED_DATA = [
  "career-library",
  "evidence-records",
  "wording-variants",
  "artifact-references",
  "working-drafts",
  "submitted-snapshots",
] as const;
const EXCLUDED_DATA = [
  "career-profile",
  "search-preferences",
  "job-discovery",
  "uploaded-font-files",
  "credentials",
] as const;

const definedValueSchema = z.unknown().refine((value) => value !== undefined);
const backupEnvelopeSchema = z.object({
  format: z.literal(LOCAL_WORKSPACE_BACKUP_FORMAT),
  version: z.literal(LOCAL_WORKSPACE_BACKUP_VERSION),
  exportedAt: z.string().datetime(),
  warnings: z.array(z.string()),
  scope: z.object({
    includes: z.array(z.string()),
    excludes: z.array(z.string()),
  }).strict(),
  data: z.object({
    careerLibrary: definedValueSchema,
    resumeDrafts: definedValueSchema,
  }).strict(),
}).strict();

export type ParsedLocalWorkspaceBackup = {
  exportedAt: string;
  warnings: string[];
  careerLibrary: CareerLibraryStore;
  resumeDrafts: ResumeDraftStore;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assertNoDroppedFields(original: unknown, parsed: unknown, path: string): void {
  if (Array.isArray(original) && Array.isArray(parsed)) {
    original.forEach((value, index) => assertNoDroppedFields(value, parsed[index], `${path}[${index}]`));
  } else if (isRecord(original) && isRecord(parsed)) {
    for (const [key, value] of Object.entries(original)) {
      if (!Object.hasOwn(parsed, key)) {
        throw new Error(`The workspace backup contains unsupported field "${path}.${key}".`);
      }
      assertNoDroppedFields(value, parsed[key], `${path}.${key}`);
    }
  }
}

function assertUniqueResumeEntryIds(
  resume: { readonly [section in "experience" | "education" | "projects" | "certifications"]: readonly { readonly id: string }[] },
  context: string,
): void {
  for (const section of ["experience", "education", "projects", "certifications"] as const) {
    const ids = resume[section].map((entry) => entry.id);
    if (new Set(ids).size !== ids.length) {
      throw new Error(`${context} contains duplicate IDs in ${section}.`);
    }
  }
}

export type LocalWorkspaceRestoreBaseline = {
  careerLibraryRaw: string | null;
  resumeDraftsRaw: string | null;
};

export type LocalWorkspaceRestorePlan = {
  careerLibrary: CareerLibraryStore;
  resumeDrafts: ResumeDraftStore;
  baseline: LocalWorkspaceRestoreBaseline;
  counts: {
    itemsAdded: number;
    evidenceAdded: number;
    artifactsAdded: number;
    draftsAdded: number;
    snapshotsAdded: number;
    draftsImportedAsNew: number;
    alreadyPresent: number;
    conflicts: number;
  };
  conflicts: string[];
  /** Drafts from the archive that were not restored because their ID already exists. */
  skippedDrafts: { id: string; name: string }[];
  /** Drafts from the archive that were restored under a new ID with explicit approval. */
  importedDraftsAsNew: { originalId: string; newId: string; name: string }[];
  /** Referenced records that are absent from the merged workspace (and therefore from the archive or local data). */
  missingReferents: string[];
  warnings: string[];
};

export type LocalWorkspaceRestoreOptions = {
  /** IDs of conflicting archive drafts the user approved to import under a new ID. */
  importConflictingDraftsAsNew?: readonly string[];
};

const FLATTENED_RECORD_SIGNATURE =
  /^id: [0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\r?\n/i;

/** Reports referenced Career Library records that are not present in the given workspace. */
export function findMissingWorkspaceReferents(
  careerLibrary: CareerLibraryStore,
  resumeDrafts: ResumeDraftStore,
): string[] {
  const itemIds = new Set(careerLibrary.items.map((item) => item.id));
  const evidenceIds = new Set(careerLibrary.evidenceRecords.map((record) => record.id));
  const warnings = findUnresolvedSnapshotReferences(
    resumeDrafts.snapshots,
    resumeDrafts.drafts,
    careerLibrary,
  );
  for (const draft of resumeDrafts.drafts) {
    for (const reference of draft.resume.careerLibraryReferences) {
      if (!itemIds.has(reference.libraryItemId)) {
        warnings.push(
          `Working Draft "${draft.id}" references missing Career Library item "${reference.libraryItemId}".`,
        );
      }
      for (const id of reference.evidenceIds ?? []) {
        if (!evidenceIds.has(id)) {
          warnings.push(
            `Working Draft "${draft.id}" references missing Evidence Record "${id}".`,
          );
        }
      }
    }
  }
  return [...new Set(warnings)];
}

/** Flags Career Library items that look like a serialized record dumped into text. */
export function findFlattenedRecordWarnings(careerLibrary: CareerLibraryStore): string[] {
  return careerLibrary.items
    .filter((item) => FLATTENED_RECORD_SIGNATURE.test(item.canonicalText))
    .map(
      (item) =>
        `Career Library item "${item.id}" contains a flattened serialized record (its text starts with an internal "id:" line). It was not restored from structured data and needs review or removal.`,
    );
}

export function serializeLocalWorkspaceBackup(
  careerLibrary: CareerLibraryStore,
  resumeDrafts: ResumeDraftStore,
  exportedAt = new Date().toISOString(),
): string {
  const parsedCareerLibrary = parseCareerLibraryStore(
    serializeCareerLibraryStore(careerLibrary),
  );
  const parsedResumeDrafts = parseResumeDraftStore(
    serializeResumeDraftStore(resumeDrafts),
  );

  return JSON.stringify(
    {
      format: LOCAL_WORKSPACE_BACKUP_FORMAT,
      version: LOCAL_WORKSPACE_BACKUP_VERSION,
      exportedAt,
      warnings: [
        ...new Set([
          ...parsedCareerLibrary.warnings,
          ...parsedResumeDrafts.warnings,
          ...findMissingWorkspaceReferents(
            parsedCareerLibrary.store,
            parsedResumeDrafts.store,
          ),
          ...findFlattenedRecordWarnings(parsedCareerLibrary.store),
        ]),
      ],
      scope: {
        includes: INCLUDED_DATA,
        excludes: EXCLUDED_DATA,
      },
      data: {
        careerLibrary: parsedCareerLibrary.store,
        resumeDrafts: parsedResumeDrafts.store,
      },
    },
    null,
    2,
  );
}

export function parseLocalWorkspaceBackup(
  input: string,
): ParsedLocalWorkspaceBackup {
  let value: unknown;
  try {
    value = JSON.parse(input) as unknown;
  } catch {
    throw new Error("The workspace backup is not valid JSON.");
  }
  if (
    typeof value !== "object" ||
    value === null ||
    !("version" in value) ||
    value.version !== LOCAL_WORKSPACE_BACKUP_VERSION
  ) {
    const version =
      typeof value === "object" && value !== null && "version" in value
        ? String(value.version)
        : "unknown";
    throw new Error(`The workspace backup uses unsupported version "${version}".`);
  }
  const parsedEnvelope = backupEnvelopeSchema.safeParse(value);
  if (!parsedEnvelope.success) {
    throw new Error(
      `The workspace backup is malformed: ${parsedEnvelope.error.issues[0]?.message ?? "invalid archive"}.`,
    );
  }
  if (
    JSON.stringify(parsedEnvelope.data.scope.includes) !==
      JSON.stringify(INCLUDED_DATA) ||
    JSON.stringify(parsedEnvelope.data.scope.excludes) !==
      JSON.stringify(EXCLUDED_DATA)
  ) {
    throw new Error("The workspace backup declares an unsupported data scope.");
  }

  const careerLibrary = parseCareerLibraryStore(
    JSON.stringify(parsedEnvelope.data.data.careerLibrary),
  );
  const resumeDrafts = parseResumeDraftStore(
    JSON.stringify(parsedEnvelope.data.data.resumeDrafts),
  );
  const originalDrafts = parsedEnvelope.data.data.resumeDrafts;
  assertNoDroppedFields(originalDrafts, resumeDrafts.store, "data.resumeDrafts");
  assertNoDroppedFields(parsedEnvelope.data.data.careerLibrary, careerLibrary.store, "data.careerLibrary");
  if (isRecord(originalDrafts) && originalDrafts.activeDraftId !== resumeDrafts.store.activeDraftId) {
    throw new Error("The workspace backup references a missing active draft.");
  }
  for (const draft of resumeDrafts.store.drafts) {
    assertUniqueResumeEntryIds(draft.resume, `Working Draft "${draft.id}"`);
  }
  for (const snapshot of resumeDrafts.store.snapshots) {
    assertUniqueResumeEntryIds(snapshot.content, `Submitted Snapshot "${snapshot.id}"`);
    if (new Set(snapshot.sections.map((section) => section.id)).size !== snapshot.sections.length) {
      throw new Error(`Submitted Snapshot "${snapshot.id}" has duplicate section IDs.`);
    }
  }
  return {
    exportedAt: parsedEnvelope.data.exportedAt,
    warnings: [
      ...new Set([
        ...parsedEnvelope.data.warnings,
        ...careerLibrary.warnings,
        ...resumeDrafts.warnings,
      ]),
    ],
    careerLibrary: careerLibrary.store,
    resumeDrafts: resumeDrafts.store,
  };
}

export function readLocalWorkspaceForRestore(
  storage: Pick<Storage, "getItem">,
): {
  baseline: LocalWorkspaceRestoreBaseline;
  careerLibrary: CareerLibraryStore;
  resumeDrafts: ResumeDraftStore;
} {
  const careerLibraryRaw = storage.getItem(CAREER_LIBRARY_STORAGE_KEY);
  const resumeDraftsRaw = storage.getItem(RESUME_DRAFT_STORAGE_KEY);
  return {
    baseline: { careerLibraryRaw, resumeDraftsRaw },
    careerLibrary:
      careerLibraryRaw === null
        ? { version: 3, items: [], evidenceRecords: [], artifactReferences: [] }
        : parseCareerLibraryStore(careerLibraryRaw).store,
    resumeDrafts:
      resumeDraftsRaw === null
        ? createInitialResumeDraftStore()
        : parseResumeDraftStore(resumeDraftsRaw).store,
  };
}

export function createLocalWorkspaceRestorePlan(
  currentCareerLibrary: CareerLibraryStore,
  currentResumeDrafts: ResumeDraftStore,
  imported: ParsedLocalWorkspaceBackup,
  baseline: LocalWorkspaceRestoreBaseline,
  options: LocalWorkspaceRestoreOptions = {},
): LocalWorkspaceRestorePlan {
  const items = mergeById(
    currentCareerLibrary.items,
    imported.careerLibrary.items,
    "Career Library item",
  );
  const evidenceRecords = mergeById(
    currentCareerLibrary.evidenceRecords,
    imported.careerLibrary.evidenceRecords,
    "Evidence Record",
  );
  const artifactReferences = mergeById(
    currentCareerLibrary.artifactReferences,
    imported.careerLibrary.artifactReferences,
    "Artifact Reference",
  );
  const replacesUntouchedStarter = isUntouchedStarterDraftStore(
    currentResumeDrafts,
    baseline.resumeDraftsRaw,
  );
  const drafts = mergeById(
    replacesUntouchedStarter ? [] : currentResumeDrafts.drafts,
    imported.resumeDrafts.drafts,
    "Working Draft",
  );
  const approvedRenames = new Set(options.importConflictingDraftsAsNew ?? []);
  const importedDraftsAsNew: LocalWorkspaceRestorePlan["importedDraftsAsNew"] = [];
  const skippedDrafts: LocalWorkspaceRestorePlan["skippedDrafts"] = [];
  const usedDraftIds = new Set([
    ...drafts.values.map((draft) => draft.id),
    ...imported.resumeDrafts.drafts.map((draft) => draft.id),
  ]);
  const draftConflictMessages: string[] = [];
  for (const draft of drafts.skipped) {
    if (!approvedRenames.has(draft.id)) {
      skippedDrafts.push({ id: draft.id, name: draft.name });
      draftConflictMessages.push(
        `Working Draft "${draft.id}" already exists; the current record was kept and the imported draft was NOT restored.`,
      );
      continue;
    }
    let suffix = 1;
    let newId = `${draft.id}-imported`;
    while (usedDraftIds.has(newId)) newId = `${draft.id}-imported-${++suffix}`;
    usedDraftIds.add(newId);
    const name = `${draft.name} (imported)`;
    drafts.values.push({ ...draft, id: newId, name });
    drafts.added += 1;
    importedDraftsAsNew.push({ originalId: draft.id, newId, name });
  }
  drafts.conflicts = draftConflictMessages;
  const snapshots = mergeById(
    [...currentResumeDrafts.snapshots],
    [...imported.resumeDrafts.snapshots],
    "Submitted Snapshot",
  );
  const careerLibrary: CareerLibraryStore = {
    version: 3,
    items: items.values,
    evidenceRecords: evidenceRecords.values,
    artifactReferences: artifactReferences.values,
  };
  const resumeDrafts: ResumeDraftStore = {
    version: 4,
    activeDraftId: replacesUntouchedStarter
      ? imported.resumeDrafts.activeDraftId
      : currentResumeDrafts.activeDraftId,
    drafts: drafts.values,
    snapshots: snapshots.values,
  };
  const missingReferents = findMissingWorkspaceReferents(careerLibrary, resumeDrafts);
  const warnings = [
    ...imported.warnings,
    ...findUnresolvedReferences(
      careerLibrary.items,
      careerLibrary.evidenceRecords,
      careerLibrary.artifactReferences,
    ),
    ...findFlattenedRecordWarnings(careerLibrary),
  ];

  return {
    careerLibrary,
    resumeDrafts,
    baseline,
    counts: {
      itemsAdded: items.added,
      evidenceAdded: evidenceRecords.added,
      artifactsAdded: artifactReferences.added,
      draftsAdded: drafts.added,
      snapshotsAdded: snapshots.added,
      draftsImportedAsNew: importedDraftsAsNew.length,
      alreadyPresent:
        items.unchanged +
        evidenceRecords.unchanged +
        artifactReferences.unchanged +
        drafts.unchanged +
        snapshots.unchanged,
      conflicts: [
        ...items.conflicts,
        ...evidenceRecords.conflicts,
        ...artifactReferences.conflicts,
        ...drafts.conflicts,
        ...snapshots.conflicts,
      ].length,
    },
    conflicts: [
      ...items.conflicts,
      ...evidenceRecords.conflicts,
      ...artifactReferences.conflicts,
      ...drafts.conflicts,
      ...snapshots.conflicts,
    ],
    skippedDrafts,
    importedDraftsAsNew,
    missingReferents,
    warnings: [...new Set(warnings)],
  };
}

export function applyLocalWorkspaceRestore(
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem">,
  plan: LocalWorkspaceRestorePlan,
): void {
  const currentCareerLibraryRaw = storage.getItem(CAREER_LIBRARY_STORAGE_KEY);
  const currentResumeDraftsRaw = storage.getItem(RESUME_DRAFT_STORAGE_KEY);
  if (
    currentCareerLibraryRaw !== plan.baseline.careerLibraryRaw ||
    currentResumeDraftsRaw !== plan.baseline.resumeDraftsRaw
  ) {
    throw new Error(
      "Saved workspace data changed after the restore preview. Reopen the preview before applying.",
    );
  }

  const nextCareerLibraryRaw = serializeCareerLibraryStore(plan.careerLibrary);
  const nextResumeDraftsRaw = serializeResumeDraftStore(plan.resumeDrafts);
  const previous = new Map<string, string | null>([
    [CAREER_LIBRARY_STORAGE_KEY, currentCareerLibraryRaw],
    [RESUME_DRAFT_STORAGE_KEY, currentResumeDraftsRaw],
  ]);
  const written: string[] = [];

  try {
    written.push(CAREER_LIBRARY_STORAGE_KEY);
    storage.setItem(CAREER_LIBRARY_STORAGE_KEY, nextCareerLibraryRaw);
    written.push(RESUME_DRAFT_STORAGE_KEY);
    storage.setItem(RESUME_DRAFT_STORAGE_KEY, nextResumeDraftsRaw);
  } catch (error) {
    const rollbackErrors: string[] = [];
    for (const key of written.reverse()) {
      try {
        const oldValue = previous.get(key);
        if (oldValue === null) storage.removeItem(key);
        else if (oldValue !== undefined) storage.setItem(key, oldValue);
      } catch {
        rollbackErrors.push(key);
      }
    }
    const cause = error instanceof Error ? error.message : "unknown storage error";
    if (rollbackErrors.length > 0) {
      throw new Error(
        `Workspace restore failed (${cause}) and rollback could not restore: ${rollbackErrors.join(", ")}.`,
      );
    }
    throw new Error(
      `Workspace restore failed (${cause}); saved data was restored where writes had completed.`,
    );
  }
}

function isUntouchedStarterDraftStore(
  store: ResumeDraftStore,
  raw: string | null,
): boolean {
  const initial = createInitialResumeDraftStore();
  return (
    (raw === null || raw === serializeResumeDraftStore(initial)) &&
    store.activeDraftId === initial.activeDraftId &&
    store.drafts.length === 1 &&
    store.snapshots.length === 0 &&
    JSON.stringify(store.drafts[0]) === JSON.stringify(initial.drafts[0])
  );
}

function mergeById<T extends { id: string }>(
  current: T[],
  incoming: T[],
  recordType: string,
): { values: T[]; added: number; unchanged: number; skipped: T[]; conflicts: string[] } {
  const values = [...current];
  const currentById = new Map(current.map((record) => [record.id, record]));
  let added = 0;
  let unchanged = 0;
  const skipped: T[] = [];
  const conflicts: string[] = [];
  for (const record of incoming) {
    const existing = currentById.get(record.id);
    if (!existing) {
      currentById.set(record.id, record);
      values.push(record);
      added += 1;
    } else if (JSON.stringify(existing) !== JSON.stringify(record)) {
      skipped.push(record);
      conflicts.push(
        `${recordType} "${record.id}" already exists; the current record was kept.`,
      );
    } else {
      unchanged += 1;
    }
  }
  return { values, added, unchanged, skipped, conflicts };
}

function findUnresolvedSnapshotReferences(
  snapshots: ReadonlyArray<ResumeSnapshot>,
  drafts: ResumeDraftStore["drafts"],
  careerLibrary: CareerLibraryStore,
): string[] {
  const draftIds = new Set(drafts.map((draft) => draft.id));
  const itemIds = new Set(careerLibrary.items.map((item) => item.id));
  const evidenceIds = new Set(
    careerLibrary.evidenceRecords.map((record) => record.id),
  );
  const artifactIds = new Set(
    careerLibrary.artifactReferences.map((artifact) => artifact.id),
  );
  const variantIds = new Set(
    careerLibrary.items.flatMap((item) =>
      (item.variants ?? []).map((variant) => variant.id),
    ),
  );
  const warnings: string[] = [];

  for (const snapshot of snapshots) {
    if (!draftIds.has(snapshot.draftId)) {
      warnings.push(
        `Submitted Snapshot "${snapshot.id}" references missing Working Draft "${snapshot.draftId}".`,
      );
    }
    for (const source of snapshot.sources) {
      if (!itemIds.has(source.libraryItemId)) {
        warnings.push(
          `Submitted Snapshot "${snapshot.id}" references missing Career Library item "${source.libraryItemId}".`,
        );
      }
      for (const id of source.evidenceIds) {
        if (!evidenceIds.has(id)) {
          warnings.push(
            `Submitted Snapshot "${snapshot.id}" references missing Evidence Record "${id}".`,
          );
        }
      }
      for (const id of source.artifactIds ?? []) {
        if (!artifactIds.has(id)) {
          warnings.push(
            `Submitted Snapshot "${snapshot.id}" references missing Artifact Reference "${id}".`,
          );
        }
      }
      if (source.variantId && !variantIds.has(source.variantId)) {
        warnings.push(
          `Submitted Snapshot "${snapshot.id}" references missing wording variant "${source.variantId}".`,
        );
      }
    }
  }
  return warnings;
}
