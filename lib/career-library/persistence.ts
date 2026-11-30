import { parseCareerLibraryJsonDocument, serializeCareerLibraryJson } from "./format";
import type {
  CareerLibraryItem,
  CareerLibraryStore,
  ArtifactReference,
  EvidenceRecord,
} from "@/lib/resume/model";

export const CAREER_LIBRARY_STORAGE_KEY = "resume-ratt:career-library";

export type ParsedCareerLibraryStore = {
  store: CareerLibraryStore;
  migrated: boolean;
  warnings: string[];
};

export function parseCareerLibraryStore(raw: string): ParsedCareerLibraryStore {
  let version: unknown;
  try {
    const value: unknown = JSON.parse(raw);
    version =
      typeof value === "object" && value !== null && "version" in value
        ? value.version
        : undefined;
  } catch {
    throw new Error("Saved Career Library data is not valid JSON. Original data was preserved.");
  }

  const parsed = parseCareerLibraryJsonDocument(raw);
  const migrated = version === 1 || version === 2;
  const store = migrated
    ? version === 1
      ? migrateLegacyEvidence(parsed.items)
      : { ...parsed, version: 3 as const }
    : parsed;
  return {
    store,
    migrated,
    warnings: findUnresolvedReferences(
      store.items,
      store.evidenceRecords,
      store.artifactReferences,
    ),
  };
}

export function serializeCareerLibraryStore(store: CareerLibraryStore): string {
  return serializeCareerLibraryJson({ ...store, version: 3 });
}

export function migrateLegacyEvidence(
  items: CareerLibraryItem[],
  existingEvidenceRecords: EvidenceRecord[] = [],
  artifactReferences: ArtifactReference[] = [],
): CareerLibraryStore {
  const evidenceRecords = [...existingEvidenceRecords];
  const knownIds = new Set(evidenceRecords.map((record) => record.id));
  const migratedItems = items.map((item) => {
    const evidenceIds = [...(item.evidenceIds ?? [])];
    if (item.source?.trim()) {
      const id = `legacy-source-${encodeURIComponent(item.id)}`;
      const sourceAlreadyLinked = evidenceIds.some((evidenceId) =>
        evidenceRecords.some(
          (record) =>
            record.id === evidenceId &&
            record.label.trim() === item.source?.trim(),
        ),
      );
      if (!sourceAlreadyLinked) {
        if (!evidenceIds.includes(id)) evidenceIds.push(id);
        if (!knownIds.has(id)) {
          evidenceRecords.push({
            schemaVersion: 1,
            id,
            sourceType: "legacy-source",
            label: item.source,
            verificationStatus: "legacy-derived",
            createdAt: item.createdAt,
            updatedAt: item.updatedAt,
          });
          knownIds.add(id);
        }
      }
    }
    return evidenceIds.length > 0 ? { ...item, evidenceIds } : item;
  });
  return { version: 3, items: migratedItems, evidenceRecords, artifactReferences };
}

export function findUnresolvedEvidence(
  items: CareerLibraryItem[],
  evidenceRecords: EvidenceRecord[],
): string[] {
  return findUnresolvedReferences(items, evidenceRecords, []);
}

export function findUnresolvedReferences(
  items: CareerLibraryItem[],
  evidenceRecords: EvidenceRecord[],
  artifactReferences: ArtifactReference[],
): string[] {
  const knownIds = new Set(evidenceRecords.map((record) => record.id));
  const missing = new Set<string>();
  const warnings: string[] = [];
  for (const item of items) {
    for (const id of item.evidenceIds ?? []) {
      if (!knownIds.has(id)) missing.add(id);
    }
    for (const variant of item.variants ?? []) {
      for (const id of variant.evidenceIds ?? []) {
        if (!knownIds.has(id)) {
          warnings.push(
            `Wording variant "${variant.id}" references missing Evidence Record "${id}".`,
          );
        }
      }
    }
  }
  warnings.push(
    ...[...missing].map((id) => `Evidence Record "${id}" is referenced but missing.`),
  );
  const itemIds = new Set(items.map((item) => item.id));
  for (const artifact of artifactReferences) {
    for (const id of artifact.evidenceIds) {
      if (!knownIds.has(id)) {
        warnings.push(`Artifact "${artifact.id}" references missing Evidence Record "${id}".`);
      }
    }
    for (const id of artifact.careerLibraryItemIds) {
      if (!itemIds.has(id)) {
        warnings.push(`Artifact "${artifact.id}" references missing Career Library item "${id}".`);
      }
    }
  }
  return warnings;
}
