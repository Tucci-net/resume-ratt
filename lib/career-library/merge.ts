import type {
  ArtifactReference,
  CareerLibraryItem,
  CareerLibraryVariant,
  CareerLibraryStore,
  EvidenceRecord,
} from "@/lib/resume/model";

export function mergeCareerLibraryItems(
  existing: CareerLibraryItem[],
  incoming: CareerLibraryItem[],
): {
  items: CareerLibraryItem[];
  added: number;
  skipped: number;
} {
  const ids = new Set(existing.map((item) => item.id));
  const items = [...existing];
  let added = 0;
  let skipped = 0;

  for (const item of incoming) {
    if (ids.has(item.id)) {
      skipped += 1;
      continue;
    }
    ids.add(item.id);
    items.push(item);
    added += 1;
  }

  return { items, added, skipped };
}

export function mergeCareerLibraryStore(
  existing: CareerLibraryStore,
  incoming: CareerLibraryStore,
): {
  store: CareerLibraryStore;
  added: number;
  updated: number;
  skipped: number;
  conflicts: number;
  evidenceAdded: number;
  evidenceConflicts: number;
  artifactAdded: number;
  artifactConflicts: number;
} {
  const items = reconcileCareerLibraryItems(existing.items, incoming.items);
  const evidenceById = new Map(existing.evidenceRecords.map((record) => [record.id, record]));
  let evidenceAdded = 0;
  let evidenceConflicts = 0;
  for (const record of incoming.evidenceRecords) {
    const current = evidenceById.get(record.id);
    if (!current) {
      evidenceById.set(record.id, record);
      evidenceAdded += 1;
    } else if (!sameEvidenceRecord(current, record)) {
      evidenceConflicts += 1;
    }
  }
  const artifactsById = new Map(
    existing.artifactReferences.map((artifact) => [artifact.id, artifact]),
  );
  let artifactAdded = 0;
  let artifactConflicts = 0;
  for (const artifact of incoming.artifactReferences) {
    const current = artifactsById.get(artifact.id);
    if (!current) {
      artifactsById.set(artifact.id, artifact);
      artifactAdded += 1;
    } else if (!sameArtifactReference(current, artifact)) {
      artifactConflicts += 1;
    }
  }
  return {
    store: {
      version: 3,
      items: items.items,
      evidenceRecords: [...evidenceById.values()],
      artifactReferences: [...artifactsById.values()],
    },
    added: items.added,
    updated: items.updated,
    skipped: items.skipped,
    conflicts: items.conflicts,
    evidenceAdded,
    evidenceConflicts,
    artifactAdded,
    artifactConflicts,
  };
}

export function reconcileCareerLibraryItems(
  existing: CareerLibraryItem[],
  incoming: CareerLibraryItem[],
  now = new Date().toISOString(),
): {
  items: CareerLibraryItem[];
  added: number;
  updated: number;
  skipped: number;
  conflicts: number;
} {
  const items = [...existing];
  const indexById = new Map(items.map((item, index) => [item.id, index]));
  let added = 0;
  let updated = 0;
  let skipped = 0;
  let conflicts = 0;

  for (const imported of incoming) {
    const index = indexById.get(imported.id);
    if (index === undefined) {
      indexById.set(imported.id, items.length);
      items.push(imported);
      added += 1;
      continue;
    }

    const current = items[index]!;
    if (current.updatedAt !== imported.updatedAt) {
      conflicts += 1;
      continue;
    }

    if (sameCareerLibraryContent(current, imported)) {
      skipped += 1;
      continue;
    }

    items[index] = {
      ...imported,
      createdAt: current.createdAt,
      updatedAt: now,
      variants: reconcileApprovedVariants(
        current.variants ?? [],
        imported.variants ?? [],
        now,
      ),
      ...(current.canonicalText !== imported.canonicalText ||
      current.type !== imported.type
        ? { canonicalRevisionId: createRevisionId() }
        : {
            canonicalRevisionId:
              current.canonicalRevisionId ?? current.updatedAt,
          }),
    };
    updated += 1;
  }

  function reconcileApprovedVariants(
    current: CareerLibraryVariant[],
    imported: CareerLibraryVariant[],
    now: string,
  ): CareerLibraryVariant[] {
    const currentById = new Map(current.map((variant) => [variant.id, variant]));
    const retained = new Set<string>();
    const result: CareerLibraryVariant[] = [];

    for (const variant of imported) {
      const previous = currentById.get(variant.id);
      if (!previous || previous.status !== "approved") {
        result.push(variant);
        continue;
      }
      retained.add(previous.id);
      if (variant.status === "archived") {
        result.push({ ...previous, status: "archived" });
        continue;
      }
      if (variant.text.trim() !== previous.text.trim()) {
        result.push(previous);
        result.push({
          ...variant,
          id: createRevisionId(),
          status: "proposed",
          approvedAt: undefined,
          approvedBy: undefined,
          createdAt: now,
        });
        continue;
      }
      result.push(previous);
    }

    for (const variant of current) {
      if (variant.status === "approved" && !retained.has(variant.id)) {
        result.push(variant);
      }
    }
    return result;
  }

  return { items, added, updated, skipped, conflicts };
}

function createRevisionId(): string {
  return globalThis.crypto?.randomUUID?.() ??
    `revision-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function sameCareerLibraryContent(
  left: CareerLibraryItem,
  right: CareerLibraryItem,
): boolean {
  return (
    left.type === right.type &&
    left.canonicalText === right.canonicalText &&
    JSON.stringify(left.tags) === JSON.stringify(right.tags) &&
    JSON.stringify(left.skills) === JSON.stringify(right.skills) &&
    JSON.stringify(left.metrics) === JSON.stringify(right.metrics) &&
    JSON.stringify(left.evidenceIds ?? []) ===
      JSON.stringify(right.evidenceIds ?? []) &&
    Boolean(left.restricted) === Boolean(right.restricted) &&
    JSON.stringify(left.variants ?? []) === JSON.stringify(right.variants ?? []) &&
    left.source === right.source &&
    left.verificationStatus === right.verificationStatus
  );
}

function sameEvidenceRecord(left: EvidenceRecord, right: EvidenceRecord): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function sameArtifactReference(
  left: ArtifactReference,
  right: ArtifactReference,
): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}
