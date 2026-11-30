import { parseCareerLibraryJsonDocument, serializeCareerLibraryJson } from "./format";
import type {
  CareerLibraryItem,
  CareerLibraryStore,
  EvidenceRecord,
} from "@/lib/resume/model";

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
  const migrated = version === 1;
  const store = migrated
    ? migrateLegacyEvidence(parsed.items)
    : parsed;
  return {
    store,
    migrated,
    warnings: findUnresolvedEvidence(store.items, store.evidenceRecords),
  };
}

export function serializeCareerLibraryStore(store: CareerLibraryStore): string {
  return serializeCareerLibraryJson({ ...store, version: 2 });
}

export function migrateLegacyEvidence(
  items: CareerLibraryItem[],
  existingEvidenceRecords: EvidenceRecord[] = [],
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
  return { version: 2, items: migratedItems, evidenceRecords };
}

export function findUnresolvedEvidence(
  items: CareerLibraryItem[],
  evidenceRecords: EvidenceRecord[],
): string[] {
  const knownIds = new Set(evidenceRecords.map((record) => record.id));
  const missing = new Set<string>();
  for (const item of items) {
    for (const id of item.evidenceIds ?? []) {
      if (!knownIds.has(id)) missing.add(id);
    }
  }
  return [...missing].map((id) => `Evidence Record "${id}" is referenced but missing.`);
}
