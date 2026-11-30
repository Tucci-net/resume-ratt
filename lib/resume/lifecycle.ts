import type {
  ArtifactReference,
  CareerLibraryItem,
  CareerLibraryVariant,
  ResumeContent,
  ResumeLibraryReference,
  ResumeSnapshot,
  ResumeSnapshotSource,
} from "@/lib/resume/model";
import type { ResumeDraft } from "@/lib/resume/persistence";

export type StaleResumeReference = {
  reference: ResumeLibraryReference;
  item: CareerLibraryItem | null;
  sourceRevisionId: string;
  currentRevisionId: string | null;
};

export function getStaleResumeReferences(
  resume: ResumeContent,
  items: CareerLibraryItem[],
): StaleResumeReference[] {
  const itemsById = new Map(items.map((item) => [item.id, item]));
  return resume.careerLibraryReferences.flatMap((reference) => {
    const item = itemsById.get(reference.libraryItemId) ?? null;
    const sourceRevisionId =
      reference.canonicalRevisionId ??
      reference.libraryItemUpdatedAt ??
      "revision-unknown";
    const currentRevisionId = item
      ? (item.canonicalRevisionId ?? item.updatedAt)
      : null;
    return !item || sourceRevisionId !== currentRevisionId
      ? [{ reference, item, sourceRevisionId, currentRevisionId }]
      : [];
  });
}

export function updateDraftPresentationReferences(
  previous: ResumeContent,
  updated: ResumeContent,
): ResumeContent {
  const previousReferences = new Map(
    previous.careerLibraryReferences.map((reference) => [reference.libraryItemId, reference]),
  );
  const sectionsWithNewReferences = new Set(
    updated.careerLibraryReferences
      .filter((reference) => {
        const previousReference = previousReferences.get(reference.libraryItemId);
        return !previousReference ||
          (!previousReference.resumeText.trim() && Boolean(reference.resumeText.trim()));
      })
      .map((reference) => reference.section),
  );
  const references = updated.careerLibraryReferences.map((reference) => {
    const previousReference = previousReferences.get(reference.libraryItemId);
    if (
      (reference.section === "summary" || reference.section === "skills") &&
      sectionsWithNewReferences.has(reference.section)
    ) {
      if (!previousReference || !previousReference.resumeText.trim()) return reference;
      const previousText = sectionText(previous, reference.section);
      const updatedText = sectionText(updated, reference.section);
      if (isAppendOnly(previousText, updatedText, reference.section)) return reference;
      return { ...reference, provenanceStatus: "ambiguous" as const };
    }
    const resumeText = getPresentationText(previous, updated, reference);
    const contentChanged =
      sectionText(previous, reference.section) !==
      sectionText(updated, reference.section);
    if (resumeText !== reference.resumeText) {
      return {
        ...reference,
        resumeText,
        variantId: undefined,
        provenanceStatus:
          resumeText.trim() === reference.canonicalTextAtLink?.trim()
            ? "exact" as const
            : "ambiguous" as const,
      };
    }
    if (
      contentChanged &&
      reference.resumeText.trim() &&
      !containsReferenceText(updated, reference)
    ) {
      return { ...reference, provenanceStatus: "ambiguous" as const };
    }
    return reference;
  });
  return { ...updated, careerLibraryReferences: references };
}

export function proposeCareerLibraryVariant(
  item: CareerLibraryItem,
  text: string,
  sourceDraftId: string,
  now = new Date().toISOString(),
  id = createId(),
): { item: CareerLibraryItem; variant: CareerLibraryVariant } {
  const normalized = text.trim();
  if (!normalized) throw new Error("A proposed wording variant cannot be empty.");
  if (normalized === item.canonicalText.trim()) {
    throw new Error("This wording already matches the canonical career evidence.");
  }
  const existing = item.variants?.find(
    (variant) =>
      variant.text.trim() === normalized &&
      variant.status !== "rejected" &&
      variant.status !== "archived",
  );
  if (existing) {
    throw new Error("This wording variant has already been proposed.");
  }
  const variant: CareerLibraryVariant = {
    id,
    text: normalized,
    status: "proposed",
    evidenceIds: [...(item.evidenceIds ?? [])],
    sourceDraftId,
    createdAt: now,
  };
  return {
    item: {
      ...item,
      canonicalRevisionId:
        item.canonicalRevisionId ?? item.updatedAt,
      variants: [...(item.variants ?? []), variant],
      updatedAt: now,
    },
    variant,
  };
}

export function createResumeSnapshot(
  draft: ResumeDraft,
  items: CareerLibraryItem[],
  targetApplicationId: string,
  submittedAt = new Date().toISOString(),
  id = createId(),
  artifactReferences: ArtifactReference[] = [],
): ResumeSnapshot {
  const target = targetApplicationId.trim();
  if (!target) throw new Error("Enter a target job or application ID before submitting.");

  const itemsById = new Map(items.map((item) => [item.id, item]));
  const visibleSections = new Set(
    draft.sections.filter((section) => section.visible).map((section) => section.id),
  );
  const sources: ResumeSnapshotSource[] = [];
  const seen = new Set<string>();
  for (const reference of draft.resume.careerLibraryReferences) {
    if (!visibleSections.has(reference.section) || !reference.resumeText.trim()) continue;
    if (seen.has(reference.libraryItemId)) continue;
    seen.add(reference.libraryItemId);
    const item = itemsById.get(reference.libraryItemId);
    const referencedEvidenceIds = reference.evidenceIds ?? [];
    const artifactIds = new Set([
      ...(reference.artifactIds ?? []),
      ...artifactReferences
        .filter((artifact) =>
          artifact.careerLibraryItemIds.includes(reference.libraryItemId) ||
          artifact.evidenceIds.some((evidenceId) =>
            referencedEvidenceIds.includes(evidenceId),
          ),
        )
        .map((artifact) => artifact.id),
    ]);
    const currentRevisionId = item
      ? (item.canonicalRevisionId ?? item.updatedAt)
      : null;
    const sourceRevisionId =
      reference.canonicalRevisionId ??
      reference.libraryItemUpdatedAt ??
      currentRevisionId ??
      "revision-unknown";
    sources.push({
      libraryItemId: reference.libraryItemId,
      evidenceIds: [...(reference.evidenceIds ?? [])],
      artifactIds: [...artifactIds],
      ...(reference.variantId ? { variantId: reference.variantId } : {}),
      provenanceStatus: reference.provenanceStatus ?? "ambiguous",
      canonicalRevisionId: sourceRevisionId,
      canonicalTextAtSubmission:
        currentRevisionId === sourceRevisionId
          ? item?.canonicalText ?? reference.resumeText
          : (reference.canonicalTextAtLink ?? item?.canonicalText ?? reference.resumeText),
    });
  }

  return deepFreeze(
    structuredClone({
      id,
      draftId: draft.id,
      draftName: draft.name,
      targetApplicationId: target,
      submittedAt,
      content: draft.resume,
      design: draft.design,
      sections: draft.sections,
      sources,
    }),
  );
}

function sectionText(
  resume: ResumeContent,
  section: ResumeLibraryReference["section"],
): string {
  switch (section) {
    case "summary":
      return resume.summary;
    case "skills":
      return resume.skills;
    case "experience":
      return JSON.stringify(resume.experience);
    case "education":
      return JSON.stringify(resume.education);
    case "projects":
      return JSON.stringify(resume.projects);
    case "certifications":
      return JSON.stringify(resume.certifications);
  }
}

function isAppendOnly(
  previous: string,
  updated: string,
  section: "summary" | "skills",
): boolean {
  const separator = section === "summary" ? /\n\s*\n/ : /[,\n]/;
  const previousParts = previous.split(separator).map((part) => part.trim()).filter(Boolean);
  const updatedParts = updated.split(separator).map((part) => part.trim()).filter(Boolean);
  return previousParts.length <= updatedParts.length &&
    previousParts.every((part, index) => part === updatedParts[index]);
}

function containsReferenceText(
  resume: ResumeContent,
  reference: ResumeLibraryReference,
): boolean {
  if (reference.section === "summary") {
    return resume.summary
      .split(/\n\s*\n/)
      .some((part) => part.trim() === reference.resumeText.trim());
  }
  if (reference.section === "skills") {
    return resume.skills
      .split(/[,\n]/)
      .some((part) => part.trim() === reference.resumeText.trim());
  }
  return true;
}

function getPresentationText(
  previous: ResumeContent,
  updated: ResumeContent,
  reference: ResumeLibraryReference,
): string {
  switch (reference.section) {
    case "summary":
      return extractEditedReferenceText(
        previous.summary,
        updated.summary,
        reference.resumeText,
        /\n\s*\n/,
      );
    case "skills":
      return extractEditedReferenceText(
        previous.skills,
        updated.skills,
        reference.resumeText,
        /[,\n]/,
      );
    case "experience": {
      const currentEntry = updated.experience.find(
        (entry) => entry.id === reference.libraryItemId,
      );
      if (currentEntry) {
        return [
          [currentEntry.jobTitle, currentEntry.employer]
            .map((value) => value.trim())
            .filter(Boolean)
            .join(" — "),
          ...currentEntry.accomplishments.map((line) => line.trim()),
        ]
          .filter(Boolean)
          .join("\n");
      }
      if (reference.type === "accomplishment") {
        const oldIndex = previous.experience.findIndex((entry) =>
          entry.accomplishments.includes(reference.resumeText),
        );
        if (oldIndex >= 0) {
          const oldEntry = previous.experience[oldIndex]!;
          const bulletIndex = oldEntry.accomplishments.indexOf(reference.resumeText);
          const currentEntry = updated.experience.find((entry) => entry.id === oldEntry.id);
          if (!currentEntry) return "";
          if (currentEntry.accomplishments.includes(reference.resumeText)) return reference.resumeText;
          if (currentEntry.accomplishments.length < oldEntry.accomplishments.length) return "";
          return currentEntry.accomplishments[bulletIndex] ?? "";
        }
      }
      return reference.type === "experience" ? "" : reference.resumeText;
    }
    case "education":
      return serializeEntry(
        updated.education.find((entry) => entry.id === reference.libraryItemId),
        (entry) => [entry.institution, entry.degree, entry.fieldOfStudy],
      );
    case "projects":
      return serializeEntry(
        updated.projects.find((entry) => entry.id === reference.libraryItemId),
        (entry) => [entry.name, entry.subtitle, entry.description],
      );
    case "certifications":
      return serializeEntry(
        updated.certifications.find((entry) => entry.id === reference.libraryItemId),
        (entry) => [entry.name, entry.issuer],
      );
  }
}

function extractEditedReferenceText(
  previousText: string,
  updatedText: string,
  referenceText: string,
  separator: RegExp,
): string {
  if (!referenceText) return "";
  if (previousText === referenceText) return updatedText;
  const start = previousText.indexOf(referenceText);
  if (start < 0) return referenceText;
  const prefix = previousText.slice(0, start);
  const suffix = previousText.slice(start + referenceText.length);
  if (
    updatedText.startsWith(prefix) &&
    updatedText.endsWith(suffix) &&
    updatedText.length >= prefix.length + suffix.length
  ) {
    return updatedText.slice(prefix.length, updatedText.length - suffix.length);
  }
  const split = (value: string) =>
    value.split(separator).map((part) => part.trim()).filter(Boolean);
  const previousParts = split(previousText);
  const referenceParts = split(referenceText);
  const matchingIndexes = referenceParts.length === 0 ? [] : previousParts.flatMap((_, index) =>
    referenceParts.every((part, offset) => previousParts[index + offset] === part)
      ? [index]
      : [],
  );
  if (matchingIndexes.length === 1) {
    const referenceIndex = matchingIndexes[0]!;
    const remaining = previousParts.filter((_, index) =>
      index < referenceIndex || index >= referenceIndex + referenceParts.length,
    );
    const updatedParts = split(updatedText);
    if (
      remaining.length === updatedParts.length &&
      remaining.every((part, index) => part === updatedParts[index])
    ) {
      return "";
    }
  }
  return referenceText;
}

function serializeEntry<T>(
  entry: T | undefined,
  values: (entry: T) => string[],
): string {
  return entry
    ? values(entry)
        .map((value) => value.trim())
        .filter(Boolean)
        .join("\n")
    : "";
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const nested of Object.values(value)) deepFreeze(nested);
  }
  return value;
}

function createId(): string {
  return globalThis.crypto?.randomUUID?.() ??
    `resume-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}
