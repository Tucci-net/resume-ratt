"use client";

import { useEffect, useState } from "react";
import type { ChangeEvent, Dispatch, ReactNode, SetStateAction } from "react";
import { Download, FileText, Plus, Trash2, Upload, X } from "lucide-react";
import { AccordionSection } from "@/components/features/accordion-section";
import type { useCareerLibrary } from "@/hooks/use-career-library";
import {
  parseCareerLibraryJsonDocument,
  parseCareerLibraryMarkdownDocument,
  serializeCareerLibraryJson,
  serializeCareerLibraryMarkdown,
} from "@/lib/career-library/format";
import {
  mergeCareerLibraryStore,
} from "@/lib/career-library/merge";
import {
  findUnresolvedReferences,
  migrateLegacyEvidence,
} from "@/lib/career-library/persistence";
import { proposeCareerLibraryVariant } from "@/lib/resume/lifecycle";
import { splitResumeItems } from "@/lib/resume/format";
import { findEvidenceOverlap } from "@/lib/tailoring/matching";
import type { NormalizedJob } from "@/lib/job-discovery/model";
import {
  isNativeWorkspaceBackup,
  parseResumeJson,
  parseResumeMarkdown,
  parseResumeText,
} from "@/lib/resume/import";
import type { ResumeImportCandidate } from "@/lib/resume/import";
import type {
  ArtifactReference,
  CareerLibraryItem,
  CareerLibraryItemType,
  CareerLibraryVerificationStatus,
  EvidenceRecord,
  EvidenceSourceType,
  EvidenceVerificationStatus,
  ResumeContent,
  ResumeLibraryReference,
  ResumeSectionId,
} from "@/lib/resume/model";
import { RESUME_SECTION_LABELS } from "@/lib/resume/sections";

const TYPES: CareerLibraryItemType[] = [
  "accomplishment",
  "experience",
  "project",
  "skill",
  "summary",
  "education",
  "certification",
];
const STATUSES: CareerLibraryVerificationStatus[] = [
  "unverified",
  "self-verified",
  "verified",
];
const EVIDENCE_SOURCE_TYPES: EvidenceSourceType[] = [
  "document",
  "website",
  "repository",
  "user-attestation",
  "other",
];
const EVIDENCE_STATUSES: EvidenceVerificationStatus[] = [
  "unverified",
  "self-verified",
  "verified",
];
const ARTIFACT_KINDS: ArtifactReference["kind"][] = [
  "document",
  "email",
  "website",
  "repository",
  "other",
];
const INPUT_CLASS =
  "mt-1 w-full rounded-md border border-neutral-300 bg-transparent px-3 py-2 text-sm outline-none focus:border-blue-500 dark:border-neutral-700";

export function CareerLibraryPanel({
  resume,
  setResume,
  draftId,
  careerLibrary,
  onWorkspaceImport,
  selectedJob,
}: {
  resume: ResumeContent;
  setResume: Dispatch<SetStateAction<ResumeContent>>;
  draftId: string;
  careerLibrary: ReturnType<typeof useCareerLibrary>;
  onWorkspaceImport: (contents: string) => void;
  selectedJob?: NormalizedJob;
}) {
  const {
    items,
    evidenceRecords,
    artifactReferences,
    isLoaded,
    recoveryRequired,
    error,
    migrationWarnings,
    setError,
    updateItems,
    updateEvidenceRecords,
    updateArtifactReferences,
    startFreshAfterRecovery,
  } = careerLibrary;
  const [newType, setNewType] =
    useState<CareerLibraryItemType>("accomplishment");
  const [newText, setNewText] = useState("");
  const [newTags, setNewTags] = useState("");
  const [newSkills, setNewSkills] = useState("");
  const [newMetrics, setNewMetrics] = useState("");
  const [newSource, setNewSource] = useState("");
  const [newRestricted, setNewRestricted] = useState(false);
  const [evidenceTargetItemId, setEvidenceTargetItemId] = useState("");
  const [evidenceSourceType, setEvidenceSourceType] =
    useState<EvidenceSourceType>("document");
  const [evidenceLabel, setEvidenceLabel] = useState("");
  const [evidenceReference, setEvidenceReference] = useState("");
  const [evidenceExcerpt, setEvidenceExcerpt] = useState("");
  const [existingEvidenceId, setExistingEvidenceId] = useState("");
  const [artifactKind, setArtifactKind] =
    useState<ArtifactReference["kind"]>("document");
  const [artifactLabel, setArtifactLabel] = useState("");
  const [artifactUri, setArtifactUri] = useState("");
  const [artifactDetail, setArtifactDetail] = useState("");
  const [artifactItemIds, setArtifactItemIds] = useState<string[]>([]);
  const [artifactEvidenceIds, setArtifactEvidenceIds] = useState<string[]>([]);
  const [notice, setNotice] = useState("");
  const [isResumeImportOpen, setIsResumeImportOpen] = useState(false);
  const [resumeImportText, setResumeImportText] = useState("");
  const [resumeImportCandidates, setResumeImportCandidates] = useState<
    ResumeImportCandidate[]
  >([]);
  const [selectedImportIds, setSelectedImportIds] = useState<string[]>([]);
  const [resumeImportError, setResumeImportError] = useState("");

  function addItem() {
    const canonicalText = newText.trim();
    if (!canonicalText) {
      setError("Enter canonical text before adding a library item.");
      return;
    }
    const now = new Date().toISOString();
    const item: CareerLibraryItem = {
      id: crypto.randomUUID(),
      type: newType,
      canonicalText,
      canonicalRevisionId: crypto.randomUUID(),
      tags: parseList(newTags),
      skills: parseList(newSkills),
      metrics: parseList(newMetrics),
      ...(newRestricted ? { restricted: true } : {}),
      ...(newSource.trim() ? { source: newSource.trim() } : {}),
      verificationStatus: "unverified",
      createdAt: now,
      updatedAt: now,
    };
    updateItems((current) => [...current, item]);
    setNewText("");
    setNewTags("");
    setNewSkills("");
    setNewMetrics("");
    setNewSource("");
    setNewRestricted(false);
    setError("");
    setNotice("Added to the Career Library.");
  }

  function updateItem(id: string, patch: Partial<CareerLibraryItem>) {
    const previous = items.find((item) => item.id === id);
    if (previous) {
      const updated = {
        ...previous,
        ...patch,
        id: previous.id,
        updatedAt: new Date().toISOString(),
        canonicalRevisionId:
          "canonicalText" in patch || "type" in patch
            ? crypto.randomUUID()
            : (previous.canonicalRevisionId ?? previous.updatedAt),
      };
      updateItems((current) =>
        current.map((item) => (item.id === id ? updated : item)),
      );
      return;
    }
    updateItems((current) =>
      current.map((item) =>
        item.id === id
          ? { ...item, ...patch, id: item.id, updatedAt: new Date().toISOString() }
          : item,
      ),
    );
  }

  function insertItem(
    item: CareerLibraryItem,
    resumeText: string,
    relationship: "copy" | "reference",
    variantId?: string,
  ) {
    const existingReference = resume.careerLibraryReferences.find(
      (reference) => reference.libraryItemId === item.id,
    );
    if (existingReference?.resumeText.trim()) {
      setError("This Career Library item is already used in this resume.");
      return;
    }
    const wording = resumeText.trim();
    if (!wording) {
      setError("Resume-specific wording cannot be empty.");
      return;
    }
    const variant = variantId
      ? item.variants?.find((entry) => entry.id === variantId)
      : undefined;
    if (variantId && (!variant || variant.status !== "approved")) {
      setError("Only an explicitly approved wording variant can be selected.");
      return;
    }
    if (
      variant &&
      (variant.evidenceIds ?? []).some((id) => {
        const record = evidenceRecords.find((entry) => entry.id === id);
        return !record || Boolean(record.archivedAt);
      })
    ) {
      setError("This wording variant has missing or archived supporting evidence.");
      return;
    }
    const section = getTargetSection(item.type);
    const reference: ResumeLibraryReference = {
      libraryItemId: item.id,
      type: item.type,
      section,
      relationship,
      resumeText: wording,
      libraryItemUpdatedAt: item.updatedAt,
      canonicalRevisionId: item.canonicalRevisionId ?? item.updatedAt,
      canonicalTextAtLink: item.canonicalText,
      evidenceIds: [...(variant?.evidenceIds ?? item.evidenceIds ?? [])],
      ...(variant ? { variantId: variant.id } : {}),
      artifactIds: artifactReferences
        .filter((artifact) =>
          !artifact.archivedAt &&
          (artifact.careerLibraryItemIds.includes(item.id) ||
            artifact.evidenceIds.some((id) => item.evidenceIds?.includes(id))),
        )
        .map((artifact) => artifact.id),
      provenanceStatus: variant
        ? "derived"
        : wording === item.canonicalText
          ? "exact"
          : "ambiguous",
    };

    setResume((current) => {
      let updated: ResumeContent = { ...current };
      switch (item.type) {
        case "experience":
          updated = {
            ...updated,
            experience: [
              ...current.experience,
              {
                id: item.id,
                employer: "",
                jobTitle: wording,
                location: "",
                startDate: "",
                endDate: "",
                currentRole: false,
                accomplishments: [],
              },
            ],
          };
          break;
        case "accomplishment": {
          const experience = [...current.experience];
          const lastIndex = experience.length - 1;
          if (lastIndex >= 0) {
            const last = experience[lastIndex]!;
            experience[lastIndex] = {
              ...last,
              accomplishments: [...last.accomplishments, wording],
            };
          } else {
            experience.push({
              id: crypto.randomUUID(),
              employer: "",
              jobTitle: "",
              location: "",
              startDate: "",
              endDate: "",
              currentRole: false,
              accomplishments: [wording],
            });
          }
          updated = { ...updated, experience };
          break;
        }
        case "project":
          updated = {
            ...updated,
            projects: [
              ...current.projects,
              {
                id: item.id,
                name: wording,
                subtitle: "",
                startDate: "",
                endDate: "",
                url: "",
                description: "",
                accomplishments: [],
              },
            ],
          };
          break;
        case "skill": {
          const skills = splitResumeItems(current.skills);
          if (!skills.some((skill) => skill.toLowerCase() === wording.toLowerCase())) {
            skills.push(wording);
          }
          updated = { ...updated, skills: skills.join(", ") };
          break;
        }
        case "summary":
          updated = {
            ...updated,
            summary: [current.summary.trim(), wording].filter(Boolean).join("\n\n"),
          };
          break;
        case "education":
          updated = {
            ...updated,
            education: [
              ...current.education,
              {
                id: item.id,
                institution: wording,
                degree: "",
                fieldOfStudy: "",
                location: "",
                startDate: "",
                endDate: "",
                currentlyEnrolled: false,
                gpa: "",
                honors: "",
              },
            ],
          };
          break;
        case "certification":
          updated = {
            ...updated,
            certifications: [
              ...current.certifications,
              {
                id: item.id,
                name: wording,
                issuer: "",
                issueDate: "",
                expirationDate: "",
                credentialId: "",
                credentialUrl: "",
              },
            ],
          };
          break;
      }

      return {
        ...updated,
        careerLibraryReferences: existingReference
          ? current.careerLibraryReferences.map((entry) =>
              entry.libraryItemId === item.id ? reference : entry,
            )
          : [...current.careerLibraryReferences, reference],
      };
    });
    setError("");
    setNotice(
      `Added resume wording to ${RESUME_SECTION_LABELS[section]}. Canonical library text is unchanged.`,
    );
  }

  function addEvidenceRecord() {
    const item = items.find((entry) => entry.id === evidenceTargetItemId);
    const label = evidenceLabel.trim();
    if (!item || !label) {
      setError("Choose a Career Library item and enter an Evidence Record label.");
      return;
    }
    const now = new Date().toISOString();
    const record: EvidenceRecord = {
      schemaVersion: 1,
      id: crypto.randomUUID(),
      sourceType: evidenceSourceType,
      label,
      ...(evidenceReference.trim() ? { reference: evidenceReference.trim() } : {}),
      ...(evidenceExcerpt.trim() ? { excerpt: evidenceExcerpt.trim() } : {}),
      verificationStatus: "unverified",
      createdAt: now,
      updatedAt: now,
    };
    updateEvidenceRecords((current) => [...current, record]);
    updateItem(item.id, {
      evidenceIds: [...new Set([...(item.evidenceIds ?? []), record.id])],
    });
    setEvidenceLabel("");
    setEvidenceReference("");
    setEvidenceExcerpt("");
    setError("");
    setNotice("Evidence Record created and linked. It remains unverified until you review it.");
  }

  function linkExistingEvidence() {
    const item = items.find((entry) => entry.id === evidenceTargetItemId);
    const record = evidenceRecords.find((entry) => entry.id === existingEvidenceId);
    if (!item || !record) {
      setError("Choose a Career Library item and an Evidence Record.");
      return;
    }
    if (item.evidenceIds?.includes(record.id)) {
      setError("This Evidence Record is already linked to that Career Library item.");
      return;
    }
    updateItem(item.id, {
      evidenceIds: [...(item.evidenceIds ?? []), record.id],
    });
    setError("");
    setNotice("Evidence Record linked. Its presence does not independently verify the claim.");
  }

  function updateEvidenceRecord(
    id: string,
    patch: Partial<EvidenceRecord>,
  ) {
    updateEvidenceRecords((current) =>
      current.map((record) =>
        record.id === id
          ? { ...record, ...patch, id: record.id, updatedAt: new Date().toISOString() }
          : record,
      ),
    );
  }

  function archiveEvidenceRecord(id: string) {
    const now = new Date().toISOString();
    updateEvidenceRecord(id, { archivedAt: now });
    setNotice("Evidence Record archived; existing claim links are retained.");
  }

  function addArtifactReference() {
    const label = artifactLabel.trim();
    if (!label) {
      setError("Enter a label for the Artifact Reference.");
      return;
    }
    if (artifactItemIds.length === 0 && artifactEvidenceIds.length === 0) {
      setError("Link the Artifact Reference to at least one claim or Evidence Record.");
      return;
    }
    const now = new Date().toISOString();
    const artifact: ArtifactReference = {
      schemaVersion: 1,
      id: crypto.randomUUID(),
      kind: artifactKind,
      label,
      ...(artifactUri.trim() ? { uri: artifactUri.trim() } : {}),
      ...(artifactDetail.trim() ? { detail: artifactDetail.trim() } : {}),
      careerLibraryItemIds: artifactItemIds,
      evidenceIds: artifactEvidenceIds,
      createdAt: now,
      updatedAt: now,
    };
    updateArtifactReferences((current) => [...current, artifact]);
    setArtifactLabel("");
    setArtifactUri("");
    setArtifactDetail("");
    setArtifactItemIds([]);
    setArtifactEvidenceIds([]);
    setError("");
    setNotice("Artifact Reference created. Its presence does not independently verify a claim.");
  }

  function updateArtifactReference(id: string, patch: Partial<ArtifactReference>) {
    const currentArtifact = artifactReferences.find((artifact) => artifact.id === id);
    if (
      currentArtifact &&
      ("careerLibraryItemIds" in patch || "evidenceIds" in patch) &&
      (patch.careerLibraryItemIds ?? currentArtifact.careerLibraryItemIds).length === 0 &&
      (patch.evidenceIds ?? currentArtifact.evidenceIds).length === 0
    ) {
      setError("Artifact References must remain linked to a claim or Evidence Record.");
      return;
    }
    updateArtifactReferences((current) =>
      current.map((artifact) => {
        if (artifact.id !== id) return artifact;
        const updated = { ...artifact, ...patch };
        return {
          ...updated,
          id: artifact.id,
          updatedAt: new Date().toISOString(),
        };
      }),
    );
  }

  function archiveArtifactReference(id: string) {
    updateArtifactReference(id, { archivedAt: new Date().toISOString() });
    setNotice("Artifact Reference archived; its relationship history is retained.");
  }

  async function importFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;

    try {
      const contents = await file.text();
      const lowerName = file.name.toLowerCase();
      if (!lowerName.endsWith(".json") && !lowerName.endsWith(".md") && !lowerName.endsWith(".markdown")) {
        throw new Error("Choose a JSON or Markdown Career Library file.");
      }
      const imported = lowerName.endsWith(".json")
        ? parseCareerLibraryJsonDocument(contents)
        : parseCareerLibraryMarkdownDocument(contents);
      const migrated = migrateLegacyEvidence(
        imported.items,
        imported.evidenceRecords,
        imported.artifactReferences,
      );
      const reconciliation = mergeCareerLibraryStore(
        { version: 3, items, evidenceRecords, artifactReferences },
        migrated,
      );
      updateItems(() => reconciliation.store.items);
      updateEvidenceRecords(() => reconciliation.store.evidenceRecords);
      updateArtifactReferences(() => reconciliation.store.artifactReferences);
      const unresolved = findUnresolvedReferences(
        reconciliation.store.items,
        reconciliation.store.evidenceRecords,
        reconciliation.store.artifactReferences,
      );
      setError("");
      setNotice(
        `Imported ${reconciliation.added} items, ${reconciliation.evidenceAdded} Evidence Records, and ${reconciliation.artifactAdded} Artifact References; updated ${reconciliation.updated}, skipped ${reconciliation.skipped}, protected ${reconciliation.conflicts} conflicting items, ${reconciliation.evidenceConflicts} conflicting Evidence Records, and ${reconciliation.artifactConflicts} conflicting Artifact References${unresolved.length ? `; ${unresolved.length} reference${unresolved.length === 1 ? "" : "s"} need review` : ""}.`,
      );
    } catch (importError) {
      setError(
        importError instanceof Error
          ? importError.message
          : "The Career Library file could not be imported.",
      );
    }
  }

  function parseResumeImport(contents = resumeImportText, filename = "") {
    try {
      const lowerName = filename.toLowerCase();
      if (isNativeWorkspaceBackup(contents)) {
        onWorkspaceImport(contents);
        setResumeImportCandidates([]);
        setSelectedImportIds([]);
        setResumeImportError("");
        setIsResumeImportOpen(false);
        setNotice("Native workspace backup is ready to review in Local Workspace Backup above.");
        return;
      }
      const candidates = lowerName.endsWith(".json") ||
        contents.trimStart().startsWith("{")
        ? parseResumeJson(contents)
        : lowerName.endsWith(".md") ||
            lowerName.endsWith(".markdown") ||
            /^#\s+.+$/m.test(contents)
          ? parseResumeMarkdown(contents)
          : parseResumeText(contents);
      if (candidates.length === 0) {
        throw new Error(
          "No résumé sections were recognized. Use headings such as Summary, Experience, Education, Projects, Skills, or Certifications.",
        );
      }
      setResumeImportCandidates(candidates);
      setSelectedImportIds(
        candidates
          .filter((candidate) => !candidate.restricted)
          .map((candidate) => candidate.id),
      );
      setResumeImportError("");
    } catch (parseError) {
      setResumeImportCandidates([]);
      setSelectedImportIds([]);
      setResumeImportError(
        parseError instanceof Error
          ? parseError.message
          : "The résumé could not be parsed.",
      );
    }
  }

  async function loadResumeImportFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    try {
      const contents = await file.text();
      setResumeImportText(contents);
      parseResumeImport(contents, file.name);
    } catch (readError) {
      setResumeImportError(
        readError instanceof Error
          ? readError.message
          : "The résumé file could not be read.",
      );
    }
  }

  function approveResumeImport() {
    const chosen = resumeImportCandidates.filter((candidate) =>
      selectedImportIds.includes(candidate.id),
    );
    if (chosen.length === 0) {
      setResumeImportError("Select at least one item to import.");
      return;
    }
    const now = new Date().toISOString();
    const importedItems: CareerLibraryItem[] = chosen
      .filter(
        (candidate): candidate is ResumeImportCandidate & {
          type: Exclude<ResumeImportCandidate["type"], "contact">;
        } => candidate.type !== "contact",
      )
      .map((candidate) => ({
        id: candidate.id,
        type: candidate.type,
        canonicalText: candidate.text.trim(),
        tags: [candidate.section],
        skills: [],
        metrics: [],
        ...(candidate.restricted ? { restricted: true } : {}),
        source: "Résumé import",
        verificationStatus: "unverified",
        createdAt: now,
        updatedAt: now,
        canonicalRevisionId: crypto.randomUUID(),
      }));
    if (importedItems.length > 0) {
      updateItems((current) => [...current, ...importedItems]);
    }
    const contactCandidate = chosen.find(
      (candidate) => candidate.type === "contact",
    );
    setResume((current) =>
      appendImportedItems(
        contactCandidate
          ? { ...current, ...parseContactImport(contactCandidate.text) }
          : current,
        importedItems,
      ),
    );
    setNotice(
      `Added ${importedItems.length} reviewed item${importedItems.length === 1 ? "" : "s"} to the Career Library and updated the Working Draft.`,
    );
    setResumeImportCandidates([]);
    setSelectedImportIds([]);
    setResumeImportText("");
    setResumeImportError("");
    setIsResumeImportOpen(false);
  }

  function exportFile(format: "json" | "md") {
    try {
      const content =
        format === "json"
          ? serializeCareerLibraryJson({
              version: 3,
              items,
              evidenceRecords,
              artifactReferences,
            })
          : serializeCareerLibraryMarkdown({
              version: 3,
              items,
              evidenceRecords,
              artifactReferences,
            });
      downloadText(
        `resume-ratt-career-library.${format}`,
        content,
        format === "json" ? "application/json" : "text/markdown",
      );
      setError("");
    } catch (exportError) {
      setError(
        exportError instanceof Error
          ? exportError.message
          : "The Career Library could not be exported.",
      );
    }
  }

  if (!isLoaded) return null;

  return (
    <section className="mt-6 rounded-xl border border-neutral-200 bg-white p-5 dark:border-neutral-800 dark:bg-neutral-900 sm:p-6">
      <AccordionSection
        title={
          <span className="text-lg font-semibold">
            Career Library · Canonical Career Evidence
          </span>
        }
        description="Canonical factual claims and evidence. Draft wording is kept separate unless you propose a wording variant."
      >
        <div className="space-y-5 pt-5">
          {recoveryRequired ? (
            <div
              role="alert"
              className="rounded-md border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100"
            >
              <p>{error}</p>
              <p className="mt-2">
                Existing library data was preserved. Starting fresh replaces
                the malformed data.
              </p>
              <button
                type="button"
                onClick={startFreshAfterRecovery}
                className="mt-3 rounded-md border border-current px-3 py-1.5"
              >
                Start an empty library
              </button>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsResumeImportOpen(true)}
                  className="inline-flex items-center gap-2 rounded-md bg-black px-3 py-2 text-sm font-medium text-white dark:bg-white dark:text-black"
                >
                  <FileText className="h-4 w-4" />
                  Import Resume
                </button>
                <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-neutral-300 px-3 py-2 text-sm dark:border-neutral-700">
                  <Upload className="h-4 w-4" />
                  Import Career Data
                  <input
                    type="file"
                    accept=".json,.md,.markdown,application/json,text/markdown"
                    onChange={importFile}
                    className="sr-only"
                  />
                </label>
              </div>

              <section
                aria-label="Export Career Data"
                className="rounded-lg border border-neutral-200 p-4 dark:border-neutral-800"
              >
                <h3 className="font-medium">Export Career Data</h3>
                <p className="mt-1 text-sm text-neutral-500">
                  Versioned, importable Career Library interchange data.
                  Includes evidence and artifact relationships, not drafts or
                  submitted snapshots.
                </p>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => exportFile("json")}
                    className="inline-flex items-center gap-2 rounded-md border border-neutral-300 px-3 py-2 text-sm dark:border-neutral-700"
                  >
                    <Download className="h-4 w-4" />
                    Export JSON
                  </button>
                  <button
                    type="button"
                    onClick={() => exportFile("md")}
                    className="inline-flex items-center gap-2 rounded-md border border-neutral-300 px-3 py-2 text-sm dark:border-neutral-700"
                  >
                    <Download className="h-4 w-4" />
                    Export Markdown Vault
                  </button>
                </div>
              </section>

              {isResumeImportOpen && (
                <section
                  aria-label="Import Resume"
                  className="rounded-lg border border-blue-300 bg-blue-50/50 p-4 dark:border-blue-900 dark:bg-blue-950/20"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h3 className="font-medium">Import Resume</h3>
                      <p className="mt-1 text-sm text-neutral-600 dark:text-neutral-300">
                        Paste text or load a Markdown, text, or JSON résumé.
                        Nothing is saved until you review and approve it.
                      </p>
                    </div>
                    <button
                      type="button"
                      aria-label="Close resume import"
                      onClick={() => {
                        setIsResumeImportOpen(false);
                        setResumeImportText("");
                        setResumeImportCandidates([]);
                        setSelectedImportIds([]);
                        setResumeImportError("");
                      }}
                      className="rounded p-1 text-neutral-500 hover:bg-neutral-200 dark:hover:bg-neutral-800"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                  <textarea
                    aria-label="Résumé text to import"
                    value={resumeImportText}
                    onChange={(event) => {
                      setResumeImportText(event.target.value);
                      setResumeImportCandidates([]);
                    }}
                    rows={8}
                    placeholder={"Summary\n...\n\nExperience\n..."}
                    className={INPUT_CLASS}
                  />
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => parseResumeImport()}
                      className="rounded-md border border-neutral-300 px-3 py-2 text-sm dark:border-neutral-700"
                    >
                      Review pasted text
                    </button>
                    <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-neutral-300 px-3 py-2 text-sm dark:border-neutral-700">
                      <Upload className="h-4 w-4" />
                      Choose Markdown / JSON
                      <input
                        type="file"
                        accept=".md,.markdown,.txt,.json,text/markdown,text/plain,application/json"
                        onChange={loadResumeImportFile}
                        className="sr-only"
                      />
                    </label>
                  </div>
                  {resumeImportError && (
                    <p role="alert" className="mt-3 text-sm text-red-600">
                      {resumeImportError}
                    </p>
                  )}
                  {resumeImportCandidates.length > 0 && (
                    <div className="mt-4 space-y-3">
                      <h4 className="text-sm font-semibold">Review Import</h4>
                      {resumeImportCandidates.map((candidate) => (
                        <article
                          key={candidate.id}
                          className="rounded-md border border-neutral-200 bg-white p-3 dark:border-neutral-800 dark:bg-neutral-900"
                        >
                          <label className="flex items-center gap-2 text-sm font-medium">
                            <input
                              type="checkbox"
                              checked={selectedImportIds.includes(candidate.id)}
                              onChange={(event) =>
                                setSelectedImportIds((current) =>
                                  event.target.checked
                                    ? [...current, candidate.id]
                                    : current.filter((id) => id !== candidate.id),
                                )
                              }
                            />
                            {candidate.section} · {candidate.type}
                            {candidate.restricted && (
                              <span className="text-xs font-normal text-amber-700 dark:text-amber-300">
                                Restricted evidence · excluded by default
                              </span>
                            )}
                          </label>
                          <textarea
                            aria-label={`Edit ${candidate.section} import item`}
                            value={candidate.text}
                            onChange={(event) =>
                              setResumeImportCandidates((current) =>
                                current.map((item) =>
                                  item.id === candidate.id
                                    ? { ...item, text: event.target.value }
                                    : item,
                                ),
                              )
                            }
                            rows={3}
                            className={INPUT_CLASS}
                          />
                        </article>
                      ))}
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={approveResumeImport}
                          className="rounded-md bg-black px-3 py-2 text-sm font-medium text-white dark:bg-white dark:text-black"
                        >
                          Approve and save selected items
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setResumeImportCandidates([]);
                            setSelectedImportIds([]);
                            setResumeImportError("");
                          }}
                          className="rounded-md border border-neutral-300 px-3 py-2 text-sm dark:border-neutral-700"
                        >
                          Reject parsed items
                        </button>
                      </div>
                    </div>
                  )}
                </section>
              )}

              <div className="rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
                <h3 className="font-medium">Add canonical item</h3>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <Field label="Type">
                    <select
                      value={newType}
                      onChange={(event) =>
                        setNewType(event.target.value as CareerLibraryItemType)
                      }
                      className={INPUT_CLASS}
                    >
                      {TYPES.map((type) => (
                        <option key={type}>{type}</option>
                      ))}
                    </select>
                  </Field>
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={newRestricted}
                      onChange={(event) =>
                        setNewRestricted(event.target.checked)
                      }
                    />
                    Mark as restricted evidence
                  </label>
                  <Field label="Canonical text">
                    <textarea
                      value={newText}
                      onChange={(event) => setNewText(event.target.value)}
                      rows={2}
                      className={INPUT_CLASS}
                    />
                  </Field>
                  <Field label="Tags (comma-separated)">
                    <input
                      value={newTags}
                      onChange={(event) => setNewTags(event.target.value)}
                      className={INPUT_CLASS}
                    />
                  </Field>
                  <Field label="Skills (comma-separated)">
                    <input
                      value={newSkills}
                      onChange={(event) => setNewSkills(event.target.value)}
                      className={INPUT_CLASS}
                    />
                  </Field>
                  <Field label="Metrics (comma-separated)">
                    <input
                      value={newMetrics}
                      onChange={(event) => setNewMetrics(event.target.value)}
                      className={INPUT_CLASS}
                    />
                  </Field>
                  <Field label="Source (optional)">
                    <input
                      value={newSource}
                      onChange={(event) => setNewSource(event.target.value)}
                      className={INPUT_CLASS}
                    />
                  </Field>
                </div>
                <button
                  type="button"
                  onClick={addItem}
                  className="mt-3 inline-flex items-center gap-2 rounded-md bg-black px-3 py-2 text-sm font-medium text-white dark:bg-white dark:text-black"
                >
                  <Plus className="h-4 w-4" />
                  Add to library
                </button>
              </div>

              {[...new Set([
                ...migrationWarnings,
                ...findUnresolvedReferences(items, evidenceRecords, artifactReferences),
              ])].map((warning) => (
                <p key={warning} role="status" className="text-sm text-amber-700 dark:text-amber-300">
                  {warning}
                </p>
              ))}

              <section className="rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
                <h3 className="font-medium">Evidence Records</h3>
                <p className="mt-1 text-xs text-neutral-500">
                  Records identify sources for claims. A link or self-reported status does not independently verify a claim.
                </p>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <Field label="Career Library claim">
                    <select
                      aria-label="Career Library claim for evidence"
                      value={evidenceTargetItemId}
                      onChange={(event) => setEvidenceTargetItemId(event.target.value)}
                      className={INPUT_CLASS}
                    >
                      <option value="">Choose a claim</option>
                      {items.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.type} · {item.canonicalText.slice(0, 60)}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Source type">
                    <select
                      value={evidenceSourceType}
                      onChange={(event) => setEvidenceSourceType(event.target.value as EvidenceSourceType)}
                      className={INPUT_CLASS}
                    >
                      {EVIDENCE_SOURCE_TYPES.map((type) => (
                        <option key={type} value={type}>{type}</option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Source label">
                    <input
                      aria-label="Evidence source label"
                      value={evidenceLabel}
                      onChange={(event) => setEvidenceLabel(event.target.value)}
                      className={INPUT_CLASS}
                    />
                  </Field>
                  <Field label="Source reference or URI (optional)">
                    <input
                      aria-label="Evidence source reference"
                      value={evidenceReference}
                      onChange={(event) => setEvidenceReference(event.target.value)}
                      className={INPUT_CLASS}
                    />
                  </Field>
                  <Field label="Excerpt or supporting detail (optional)">
                    <textarea
                      aria-label="Evidence excerpt"
                      value={evidenceExcerpt}
                      onChange={(event) => setEvidenceExcerpt(event.target.value)}
                      rows={2}
                      className={INPUT_CLASS}
                    />
                  </Field>
                </div>
                <button
                  type="button"
                  disabled={!items.length}
                  onClick={addEvidenceRecord}
                  className="mt-3 rounded-md border border-neutral-300 px-3 py-2 text-sm disabled:opacity-50 dark:border-neutral-700"
                >
                  Create and link Evidence Record
                </button>
                {evidenceRecords.length > 0 && (
                  <div className="mt-4 flex flex-wrap items-end gap-2 border-t border-neutral-200 pt-3 dark:border-neutral-800">
                    <Field label="Link an existing Evidence Record">
                      <select
                        aria-label="Existing Evidence Record"
                        value={existingEvidenceId}
                        onChange={(event) => setExistingEvidenceId(event.target.value)}
                        className={INPUT_CLASS}
                      >
                        <option value="">Choose an Evidence Record</option>
                        {evidenceRecords.map((record) => (
                          <option key={record.id} value={record.id}>
                            {record.label} · {record.id}
                          </option>
                        ))}
                      </select>
                    </Field>
                    <button
                      type="button"
                      onClick={linkExistingEvidence}
                      className="rounded-md border border-neutral-300 px-3 py-2 text-sm dark:border-neutral-700"
                    >
                      Link existing record
                    </button>
                  </div>
                )}
              </section>

              <section className="rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
                <h3 className="font-medium">Artifact References</h3>
                <p className="mt-1 text-xs text-neutral-500">
                  Artifacts describe supporting materials and relationships; their presence does not independently verify a claim. Local file references are not portable, and files are never uploaded.
                </p>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <Field label="Artifact kind">
                    <select
                      aria-label="Artifact kind"
                      value={artifactKind}
                      onChange={(event) =>
                        setArtifactKind(event.target.value as ArtifactReference["kind"])
                      }
                      className={INPUT_CLASS}
                    >
                      {ARTIFACT_KINDS.map((kind) => (
                        <option key={kind} value={kind}>{kind}</option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Artifact label">
                    <input
                      aria-label="Artifact label"
                      value={artifactLabel}
                      onChange={(event) => setArtifactLabel(event.target.value)}
                      className={INPUT_CLASS}
                    />
                  </Field>
                  <Field label="Artifact URI or local path (optional)">
                    <input
                      aria-label="Artifact URI"
                      value={artifactUri}
                      onChange={(event) => setArtifactUri(event.target.value)}
                      className={INPUT_CLASS}
                    />
                  </Field>
                  <Field label="Artifact detail (optional)">
                    <textarea
                      aria-label="Artifact detail"
                      value={artifactDetail}
                      onChange={(event) => setArtifactDetail(event.target.value)}
                      rows={2}
                      className={INPUT_CLASS}
                    />
                  </Field>
                </div>
                <div className="mt-3 grid gap-4 sm:grid-cols-2">
                  <fieldset>
                    <legend className="text-sm font-medium">Related Career Library claims</legend>
                    <div className="mt-1 max-h-36 space-y-1 overflow-y-auto">
                      {items.map((item) => (
                        <label key={item.id} className="flex items-start gap-2 text-sm">
                          <input
                            type="checkbox"
                            checked={artifactItemIds.includes(item.id)}
                            onChange={(event) =>
                              setArtifactItemIds((current) =>
                                event.target.checked
                                  ? [...current, item.id]
                                  : current.filter((id) => id !== item.id),
                              )
                            }
                          />
                          <span>{item.canonicalText.slice(0, 100)}</span>
                        </label>
                      ))}
                    </div>
                  </fieldset>
                  <fieldset>
                    <legend className="text-sm font-medium">Related Evidence Records</legend>
                    <div className="mt-1 max-h-36 space-y-1 overflow-y-auto">
                      {evidenceRecords.map((record) => (
                        <label key={record.id} className="flex items-start gap-2 text-sm">
                          <input
                            type="checkbox"
                            checked={artifactEvidenceIds.includes(record.id)}
                            onChange={(event) =>
                              setArtifactEvidenceIds((current) =>
                                event.target.checked
                                  ? [...current, record.id]
                                  : current.filter((id) => id !== record.id),
                              )
                            }
                          />
                          <span>{record.label}{record.archivedAt ? " · archived" : ""}</span>
                        </label>
                      ))}
                    </div>
                  </fieldset>
                </div>
                <button
                  type="button"
                  onClick={addArtifactReference}
                  className="mt-3 rounded-md border border-neutral-300 px-3 py-2 text-sm dark:border-neutral-700"
                >
                  Add Artifact Reference
                </button>
                {artifactReferences.length > 0 && (
                  <ul className="mt-4 space-y-3 border-t border-neutral-200 pt-3 dark:border-neutral-800">
                    {artifactReferences.map((artifact) => (
                      <li
                        key={artifact.id}
                        className="rounded-md bg-neutral-50 p-3 dark:bg-neutral-800"
                      >
                        <p className="text-xs text-neutral-500">
                          {artifact.kind} · ID {artifact.id}
                          {artifact.archivedAt ? " · archived" : ""}
                        </p>
                        <label className="mt-2 block text-sm font-medium">
                          Kind
                          <select
                            aria-label={`Artifact kind ${artifact.id}`}
                            value={artifact.kind}
                            onChange={(event) =>
                              updateArtifactReference(artifact.id, {
                                kind: event.target.value as ArtifactReference["kind"],
                              })
                            }
                            disabled={Boolean(artifact.archivedAt)}
                            className={INPUT_CLASS}
                          >
                            {ARTIFACT_KINDS.map((kind) => (
                              <option key={kind} value={kind}>{kind}</option>
                            ))}
                          </select>
                        </label>
                        <label className="mt-2 block text-sm font-medium">
                          Label
                          <input
                            aria-label={`Artifact label ${artifact.id}`}
                            value={artifact.label}
                            onChange={(event) =>
                              updateArtifactReference(artifact.id, {
                                label: event.target.value,
                              })
                            }
                            disabled={Boolean(artifact.archivedAt)}
                            className={INPUT_CLASS}
                          />
                        </label>
                        <label className="mt-2 block text-sm font-medium">
                          URI or local path
                          <input
                            aria-label={`Artifact URI ${artifact.id}`}
                            value={artifact.uri ?? ""}
                            onChange={(event) =>
                              updateArtifactReference(artifact.id, {
                                uri: event.target.value || undefined,
                              })
                            }
                            disabled={Boolean(artifact.archivedAt)}
                            className={INPUT_CLASS}
                          />
                        </label>
                        <label className="mt-2 block text-sm font-medium">
                          Detail
                          <textarea
                            aria-label={`Artifact detail ${artifact.id}`}
                            value={artifact.detail ?? ""}
                            onChange={(event) =>
                              updateArtifactReference(artifact.id, {
                                detail: event.target.value || undefined,
                              })
                            }
                            disabled={Boolean(artifact.archivedAt)}
                            rows={2}
                            className={INPUT_CLASS}
                          />
                        </label>
                        {artifact.uri && isLocalOnlyArtifactUri(artifact.uri) && (
                          <p role="status" className="mt-2 text-xs text-amber-700 dark:text-amber-300">
                            Local-only reference · not portable to another device.
                          </p>
                        )}
                        <p className="mt-2 text-xs text-neutral-500">
                          Claims: {artifact.careerLibraryItemIds.map((id) =>
                            items.find((item) => item.id === id)?.canonicalText.slice(0, 40) ?? `Missing ${id}`,
                          ).join("; ") || "none"}
                        </p>
                        <p className="text-xs text-neutral-500">
                          Evidence: {artifact.evidenceIds.map((id) =>
                            evidenceRecords.find((record) => record.id === id)?.label ?? `Missing ${id}`,
                          ).join("; ") || "none"}
                        </p>
                        <details className="mt-2">
                          <summary className="cursor-pointer text-xs font-medium">
                            Edit relationships
                          </summary>
                          <div className="mt-2 grid gap-3 sm:grid-cols-2">
                            <fieldset disabled={Boolean(artifact.archivedAt)}>
                              <legend className="text-xs font-medium">Career Library claims</legend>
                              {items.map((item) => (
                                <label key={item.id} className="mt-1 flex items-start gap-2 text-xs">
                                  <input
                                    type="checkbox"
                                    checked={artifact.careerLibraryItemIds.includes(item.id)}
                                    onChange={(event) =>
                                      updateArtifactReference(artifact.id, {
                                        careerLibraryItemIds: event.target.checked
                                          ? [...artifact.careerLibraryItemIds, item.id]
                                          : artifact.careerLibraryItemIds.filter((id) => id !== item.id),
                                      })
                                    }
                                  />
                                  <span>{item.canonicalText.slice(0, 60)}</span>
                                </label>
                              ))}
                            </fieldset>
                            <fieldset disabled={Boolean(artifact.archivedAt)}>
                              <legend className="text-xs font-medium">Evidence Records</legend>
                              {evidenceRecords.map((record) => (
                                <label key={record.id} className="mt-1 flex items-start gap-2 text-xs">
                                  <input
                                    type="checkbox"
                                    checked={artifact.evidenceIds.includes(record.id)}
                                    onChange={(event) =>
                                      updateArtifactReference(artifact.id, {
                                        evidenceIds: event.target.checked
                                          ? [...artifact.evidenceIds, record.id]
                                          : artifact.evidenceIds.filter((id) => id !== record.id),
                                      })
                                    }
                                  />
                                  <span>{record.label}{record.archivedAt ? " · archived" : ""}</span>
                                </label>
                              ))}
                            </fieldset>
                          </div>
                        </details>
                        {!artifact.archivedAt && (
                          <button
                            type="button"
                            onClick={() => archiveArtifactReference(artifact.id)}
                            className="mt-2 rounded border border-neutral-300 px-2 py-1 text-xs dark:border-neutral-700"
                          >
                            Archive Artifact Reference
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              {items.length === 0 ? (
                <p className="text-sm text-neutral-500">
                  No library items yet.
                </p>
              ) : (
                <ul className="space-y-3">
                  {items.map((item) => (
                    <li key={item.id}>
                      <CareerLibraryItemCard
                        item={item}
                        evidenceRecords={evidenceRecords}
                        selectedJob={selectedJob}
                        onEvidenceStatus={(id, verificationStatus) =>
                          updateEvidenceRecord(id, { verificationStatus })
                        }
                        onArchiveEvidence={archiveEvidenceRecord}
                        onUpdate={(patch) => updateItem(item.id, patch)}
                        onDelete={() =>
                          updateItems((current) =>
                            current.filter((entry) => entry.id !== item.id),
                          )
                        }
                        onInsert={insertItem}
                      />
                    </li>
                  ))}
                </ul>
              )}

              {resume.careerLibraryReferences.length > 0 && (
                <div className="border-t border-neutral-200 pt-4 dark:border-neutral-800">
                  <h3 className="text-sm font-semibold">Canonical Career Evidence in this Working Draft</h3>
                  <ul className="mt-2 space-y-3 text-sm text-neutral-600 dark:text-neutral-300">
                    {resume.careerLibraryReferences.map((reference, index) => {
                      const item = items.find(
                        (entry) => entry.id === reference.libraryItemId,
                      );
                      const differs = Boolean(
                        item && reference.resumeText.trim() !== item.canonicalText.trim(),
                      );
                      return (
                        <li
                          key={`${reference.libraryItemId}-${index}`}
                          className="rounded-md border border-neutral-200 p-3 dark:border-neutral-800"
                        >
                          <p>
                            {reference.relationship} · {reference.type} ·{" "}
                            {reference.resumeText}
                          </p>
                          <p className="mt-1 text-xs">
                            Provenance: {reference.provenanceStatus ?? "ambiguous"} ·{" "}
                            {reference.evidenceIds?.length ?? 0} linked Evidence Record(s)
                          </p>
                          {reference.evidenceIds?.map((evidenceId) => {
                            const evidence = evidenceRecords.find(
                              (record) => record.id === evidenceId,
                            );
                            return (
                              <p
                                key={evidenceId}
                                className={
                                  !evidence || evidence.archivedAt
                                    ? "mt-1 text-xs text-amber-700 dark:text-amber-300"
                                    : "mt-1 text-xs"
                                }
                              >
                                {evidence
                                  ? `${evidence.label} · ${evidence.verificationStatus}${evidence.archivedAt ? " · archived" : ""}`
                                  : `Missing Evidence Record: ${evidenceId}`}
                              </p>
                            );
                          })}
                          {reference.artifactIds?.map((artifactId) => {
                            const artifact = artifactReferences.find(
                              (entry) => entry.id === artifactId,
                            );
                            return (
                              <p
                                key={artifactId}
                                className={
                                  !artifact || artifact.archivedAt
                                    ? "mt-1 text-xs text-amber-700 dark:text-amber-300"
                                    : "mt-1 text-xs"
                                }
                              >
                                {artifact
                                  ? `Artifact: ${artifact.label}${artifact.archivedAt ? " · archived" : ""}${artifact.uri && isLocalOnlyArtifactUri(artifact.uri) ? " · local-only" : ""}`
                                  : `Missing Artifact Reference: ${artifactId}`}
                              </p>
                            );
                          })}
                          {reference.provenanceStatus === "ambiguous" && (
                            <div className="mt-2">
                              <p className="text-xs">
                                This is an explicit user attestation, not independent verification. Evidence Records, when linked, remain separately labeled.
                              </p>
                              <button
                                type="button"
                                onClick={() => {
                                  setResume((current) => ({
                                    ...current,
                                    careerLibraryReferences:
                                      current.careerLibraryReferences.map((entry) =>
                                        entry.libraryItemId === reference.libraryItemId
                                          ? { ...entry, provenanceStatus: "user-confirmed" }
                                          : entry,
                                      ),
                                  }));
                                  setNotice("Draft wording marked user-confirmed. This does not change or verify the canonical Career Library claim.");
                                }}
                                className="mt-2 rounded-md border border-neutral-300 px-2.5 py-1.5 text-xs dark:border-neutral-700"
                              >
                                I confirm this draft wording is accurate
                              </button>
                            </div>
                          )}
                          {differs && item && (
                            <div className="mt-2">
                              <p className="text-xs">
                                Draft wording differs from canonical evidence. It remains
                                draft-only unless you explicitly propose it as a variant.
                              </p>
                              <div className="mt-2 flex flex-wrap gap-2">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setResume((current) => ({
                                      ...current,
                                      careerLibraryReferences:
                                        current.careerLibraryReferences.map((entry) =>
                                          entry.libraryItemId === item.id
                                            ? {
                                                ...entry,
                                                relationship: "copy",
                                                variantId: undefined,
                                              }
                                            : entry,
                                        ),
                                    }));
                                    setNotice("Wording saved to this Working Draft only. Canonical Career Evidence is unchanged.");
                                  }}
                                  className="rounded-md border border-neutral-300 px-2.5 py-1.5 text-xs dark:border-neutral-700"
                                >
                                  Save to this draft only
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    try {
                                      const { item: updated, variant } =
                                        proposeCareerLibraryVariant(
                                          item,
                                          reference.resumeText,
                                          draftId,
                                        );
                                      updateItems((current) =>
                                        current.map((entry) =>
                                          entry.id === item.id ? updated : entry,
                                        ),
                                      );
                                      setResume((current) => ({
                                        ...current,
                                        careerLibraryReferences:
                                          current.careerLibraryReferences.map((entry) =>
                                            entry.libraryItemId === item.id
                                              ? { ...entry, variantId: variant.id }
                                              : entry,
                                          ),
                                      }));
                                      setNotice("Proposed wording variant saved; canonical evidence is unchanged.");
                                      setError("");
                                    } catch (proposalError) {
                                      setError(
                                        proposalError instanceof Error
                                          ? proposalError.message
                                          : "The wording variant could not be proposed.",
                                      );
                                    }
                                  }}
                                  className="rounded-md border border-neutral-300 px-2.5 py-1.5 text-xs dark:border-neutral-700"
                                >
                                  Propose as a new Career Library wording variant
                                </button>
                              </div>
                            </div>
                          )}
                          {item?.variants?.filter((variant) => variant.status === "proposed")
                            .map((variant) => (
                              <p key={variant.id} className="mt-2 text-xs">
                                Proposed variant: {variant.text}
                              </p>
                            ))}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </>
          )}
          {error && !recoveryRequired && (
            <p role="alert" className="text-sm text-red-600 dark:text-red-400">
              {error}
            </p>
          )}
          {notice && (
            <p role="status" className="text-sm text-emerald-700 dark:text-emerald-400">
              {notice}
            </p>
          )}
        </div>
      </AccordionSection>
    </section>
  );
}

function appendImportedItems(
  resume: ResumeContent,
  items: CareerLibraryItem[],
): ResumeContent {
  const updated: ResumeContent = { ...resume };
  for (const item of items) {
    const parsed = parseImportedEntry(item.canonicalText);
    const firstLine = parsed.heading || item.canonicalText;
    switch (item.type) {
      case "summary":
        updated.summary = [updated.summary.trim(), item.canonicalText]
          .filter(Boolean)
          .join("\n\n");
        break;
      case "experience": {
        const [jobTitle, employer] = firstLine.split(/\s+[—–-]\s+/, 2);
        const [startDate = "", rawEndDate = ""] = splitDateRange(
          parsed.fields.get("Dates") ?? "",
        );
        updated.experience = [
          ...updated.experience,
          {
            id: item.id,
            jobTitle: jobTitle ?? firstLine,
            employer: employer ?? "",
            location: parsed.fields.get("Location") ?? "",
            startDate,
            endDate: rawEndDate === "Present" ? "" : rawEndDate,
            currentRole: rawEndDate === "Present",
            accomplishments: parsed.bodyLines,
          },
        ];
        break;
      }
      case "accomplishment":
        updated.experience = [
          ...updated.experience,
          {
            id: item.id,
            employer: "",
            jobTitle: "",
            location: "",
            startDate: "",
            endDate: "",
            currentRole: false,
            accomplishments: [item.canonicalText],
          },
        ];
        break;
      case "project":
        {
          const [name, subtitle] = firstLine.split(/\s+[—–-]\s+/, 2);
          const [startDate = "", endDate = ""] = splitDateRange(
            parsed.fields.get("Dates") ?? "",
          );
          const hasBullets = item.canonicalText
            .split("\n")
            .some((line) => /^\s*(?:[-*•]|\d+[.)])\s+/.test(line));
          updated.projects = [
            ...updated.projects,
            {
              id: item.id,
              name: name ?? firstLine,
              subtitle: subtitle ?? "",
              startDate,
              endDate,
              url: markdownLinkTarget(parsed.fields.get("URL") ?? ""),
              description:
                parsed.fields.get("Description") ??
                (hasBullets ? "" : parsed.bodyLines.join("\n")),
              accomplishments: parsed.fields.has("Description") || hasBullets
                ? parsed.bodyLines
                : [],
            },
          ];
        }
        break;
      case "education":
        {
          const [startDate = "", rawEndDate = ""] = splitDateRange(
            parsed.fields.get("Dates") ?? "",
          );
          const expectedDate = rawEndDate.startsWith("Expected ")
            ? rawEndDate.slice("Expected ".length)
            : rawEndDate;
        updated.education = [
          ...updated.education,
          {
            id: item.id,
            institution: firstLine,
            degree: parsed.fields.get("Degree") ?? "",
            fieldOfStudy: parsed.fields.get("Field") ?? "",
            location: parsed.fields.get("Location") ?? "",
            startDate,
            endDate: expectedDate,
            currentlyEnrolled:
              rawEndDate === "Currently enrolled" ||
              rawEndDate.startsWith("Expected "),
            gpa: parsed.fields.get("GPA") ?? "",
            honors:
              parsed.fields.get("Honors") ??
              parsed.bodyLines.join("\n"),
          },
        ];
        }
        break;
      case "skill": {
        const skills = splitResumeItems(updated.skills);
        for (const skill of splitResumeItems(item.canonicalText)) {
          if (!skills.some((existing) => existing.toLowerCase() === skill.toLowerCase())) {
            skills.push(skill);
          }
        }
        updated.skills = skills.join(", ");
        break;
      }
      case "certification":
        {
          const expiration = parsed.fields.get("Expires") ?? "";
        updated.certifications = [
          ...updated.certifications,
          {
            id: item.id,
            name: firstLine,
            issuer: parsed.fields.get("Issuer") ?? "",
            issueDate: parsed.fields.get("Issued") ?? "",
            expirationDate: expiration,
            credentialId: parsed.fields.get("Credential ID") ?? "",
            credentialUrl: markdownLinkTarget(parsed.fields.get("URL") ?? ""),
          },
        ];
        }
        break;
    }
  }
  updated.careerLibraryReferences = [
    ...resume.careerLibraryReferences,
    ...items.map((item) => ({
      libraryItemId: item.id,
      type: item.type,
      section: getTargetSection(item.type),
      relationship: "reference" as const,
      resumeText: item.canonicalText,
      libraryItemUpdatedAt: item.updatedAt,
      canonicalRevisionId: item.canonicalRevisionId ?? item.updatedAt,
      canonicalTextAtLink: item.canonicalText,
      evidenceIds: [],
    })),
  ];
  return updated;
}

function parseContactImport(
  text: string,
): Partial<Pick<ResumeContent, "name" | "headline" | "email" | "phone" | "location" | "website">> {
  const values: Partial<
    Pick<
      ResumeContent,
      "name" | "headline" | "email" | "phone" | "location" | "website"
    >
  > = {};
  for (const line of text.split("\n")) {
    const separator = line.indexOf(":");
    if (separator < 0) continue;
    const key = line.slice(0, separator).trim().toLowerCase();
    const rawValue = line.slice(separator + 1).trim();
    const value = key === "website" ? markdownLinkTarget(rawValue) : rawValue;
    switch (key) {
      case "name":
      case "headline":
      case "email":
      case "phone":
      case "location":
        values[key] = value;
        break;
      case "website":
        values.website = value;
        break;
    }
  }
  return values;
}

function parseImportedEntry(text: string): {
  heading: string;
  fields: Map<string, string>;
  bodyLines: string[];
} {
  const lines = text.split("\n").map((line) => line.trim()).filter(Boolean);
  const heading = (lines[0] ?? "")
    .replace(/^#{1,6}\s*/, "")
    .replace(/^\*\*(.*)\*\*$/, "$1");
  const fields = new Map<string, string>();
  const bodyLines: string[] = [];
  for (const line of lines.slice(1)) {
    const field = /^([A-Za-z][A-Za-z ]*):\s*(.*)$/.exec(line);
    if (field) {
      fields.set(field[1]!.trim(), field[2]!.trim());
    } else {
      bodyLines.push(line.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, ""));
    }
  }
  return { heading, fields, bodyLines };
}

function splitDateRange(value: string): string[] {
  return value
    ? value.split(/\s+[–—-]\s+/, 2).map((part) => part.trim())
    : [];
}

function markdownLinkTarget(value: string): string {
  const link = /^\[[^\]]+\]\((https?:\/\/[^)]+)\)$/.exec(value.trim());
  return link?.[1] ?? value.trim();
}

function isLocalOnlyArtifactUri(value: string): boolean {
  const uri = value.trim();
  if (/^https?:\/\//i.test(uri) || /^\/\//.test(uri)) return false;
  return /^file:/i.test(uri) ||
    /^[a-z]:[\\/]/i.test(uri) ||
    /^\\\\/.test(uri) ||
    /^\/(?!\/)/.test(uri) ||
    /^\.\.?(?:[\\/]|$)/.test(uri) ||
    !/^[a-z][a-z0-9+.-]*:/i.test(uri);
}

function CareerLibraryItemCard({
  item,
  evidenceRecords,
  selectedJob,
  onEvidenceStatus,
  onArchiveEvidence,
  onUpdate,
  onDelete,
  onInsert,
}: {
  item: CareerLibraryItem;
  evidenceRecords: EvidenceRecord[];
  selectedJob?: NormalizedJob;
  onEvidenceStatus: (
    id: string,
    status: EvidenceVerificationStatus,
  ) => void;
  onArchiveEvidence: (id: string) => void;
  onUpdate: (patch: Partial<CareerLibraryItem>) => void;
  onDelete: () => void;
  onInsert: (
    item: CareerLibraryItem,
    resumeText: string,
    relationship: "copy" | "reference",
    variantId?: string,
  ) => void;
}) {
  const [resumeText, setResumeText] = useState(item.canonicalText);
  const [relationship, setRelationship] =
    useState<"copy" | "reference">("copy");
  const [selectedVariantId, setSelectedVariantId] = useState("");
  const overlaps = selectedJob ? findEvidenceOverlap(selectedJob, item) : [];

  useEffect(() => setResumeText(item.canonicalText), [item.canonicalText]);

  return (
    <article className="rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-xs uppercase tracking-wide text-neutral-500">
            {item.type} · {item.verificationStatus} · ID {item.id}
          </p>
          <label className="mt-2 block text-sm font-medium">
            Canonical text
            <textarea
              value={item.canonicalText}
              onChange={(event) =>
                onUpdate({ canonicalText: event.target.value })
              }
              rows={2}
              className={INPUT_CLASS}
            />
          </label>
        </div>
        <button
          type="button"
          onClick={onDelete}
          aria-label={`Delete ${item.type} library item`}
          className="rounded-md p-2 text-neutral-500 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/30"
        >
          <Trash2 className="h-4 w-4" />
        </button>
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <Field label="Type">
          <select
            value={item.type}
            onChange={(event) =>
              onUpdate({ type: event.target.value as CareerLibraryItemType })
            }
            className={INPUT_CLASS}
          >
            {TYPES.map((type) => (
              <option key={type}>{type}</option>
            ))}
          </select>
        </Field>
        <Field label="Verification">
          <select
            value={item.verificationStatus}
            onChange={(event) =>
              onUpdate({
                verificationStatus: event.target
                  .value as CareerLibraryVerificationStatus,
              })
            }
            className={INPUT_CLASS}
          >
            {STATUSES.map((status) => (
              <option key={status}>{status}</option>
            ))}
          </select>
        </Field>
        <EditableList
          label="Tags"
          values={item.tags}
          onChange={(tags) => onUpdate({ tags })}
        />
        <EditableList
          label="Skills"
          values={item.skills}
          onChange={(skills) => onUpdate({ skills })}
        />
        <EditableList
          label="Metrics"
          values={item.metrics}
          onChange={(metrics) => onUpdate({ metrics })}
        />
        <Field label="Source">
          <input
            value={item.source ?? ""}
            onChange={(event) =>
              onUpdate({
                source: event.target.value || undefined,
              })
            }
            className={INPUT_CLASS}
          />
        </Field>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            aria-label={`Restricted evidence for ${item.id}`}
            checked={Boolean(item.restricted)}
            onChange={(event) =>
              onUpdate({ restricted: event.target.checked || undefined })
            }
          />
          Restricted evidence
        </label>
      </div>
      {item.restricted && (
        <p className="mt-2 text-xs text-amber-700 dark:text-amber-300">
          Restricted evidence · excluded by default during résumé import review.
        </p>
      )}
      {overlaps.length > 0 && (
        <aside className="mt-3 rounded-md border border-blue-200 bg-blue-50/50 p-3 text-sm dark:border-blue-900 dark:bg-blue-950/20">
          <p className="font-medium">Suggested overlap for {selectedJob?.title}</p>
          <p className="mt-1 text-xs text-neutral-600 dark:text-neutral-300">
            These text matches are suggestions only, not a qualification verdict. Select Add to resume only after reviewing the claim.
          </p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-xs">
            {overlaps.map((overlap, index) => (
              <li key={`${overlap.source}-${overlap.value}-${overlap.jobField}-${index}`}>
                {overlap.source}: “{overlap.value}” appears in the job {overlap.jobField}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs">
            Career Library claim status: {item.verificationStatus}
          </p>
          {(item.evidenceIds ?? []).length === 0 ? (
            <p className="mt-1 text-xs text-neutral-600 dark:text-neutral-300">
              No linked Evidence Records.
            </p>
          ) : (
            <ul className="mt-1 space-y-1 text-xs">
              {(item.evidenceIds ?? []).map((id) => {
                const record = evidenceRecords.find((entry) => entry.id === id);
                return (
                  <li key={id}>
                    {record
                      ? `${record.label}: ${record.verificationStatus}${record.archivedAt ? " · archived" : ""}`
                      : `Missing Evidence Record: ${id}`}
                  </li>
                );
              })}
            </ul>
          )}
        </aside>
      )}
      <div className="mt-3 border-t border-neutral-200 pt-3 dark:border-neutral-800">
        <h4 className="text-sm font-medium">Linked Evidence Records</h4>
        {(item.evidenceIds ?? []).some((id) =>
          evidenceRecords.some((record) => record.id === id && record.archivedAt),
        ) && (
          <p role="status" className="mt-1 text-xs text-amber-700 dark:text-amber-300">
            At least one linked Evidence Record is archived and no longer counts as current support. The claim-level status ({item.verificationStatus}) is retained separately.
          </p>
        )}
        {(item.evidenceIds ?? []).length === 0 ? (
          <p className="mt-1 text-xs text-neutral-500">
            No Evidence Records linked. The claim-level verification status does not establish source provenance.
          </p>
        ) : (
          <ul className="mt-2 space-y-2">
            {(item.evidenceIds ?? []).map((evidenceId) => {
              const record = evidenceRecords.find((entry) => entry.id === evidenceId);
              if (!record) {
                return (
                  <li key={evidenceId} className="text-xs text-amber-700 dark:text-amber-300">
                    Missing Evidence Record: {evidenceId}. The original reference is retained for recovery.
                  </li>
                );
              }
              return (
                <li
                  key={record.id}
                  className="rounded-md bg-neutral-50 p-2 text-sm dark:bg-neutral-800"
                >
                  <p className="font-medium">
                    {record.label}
                    {record.archivedAt ? " · archived" : ""}
                  </p>
                  <p className="text-xs text-neutral-500">
                    {record.sourceType} · {record.verificationStatus} · ID {record.id}
                  </p>
                  {record.reference && (
                    <p className="mt-1 break-all text-xs text-neutral-600 dark:text-neutral-300">
                      Reference: {record.reference}
                    </p>
                  )}
                  {record.excerpt && (
                    <p className="mt-1 whitespace-pre-wrap text-xs text-neutral-600 dark:text-neutral-300">
                      {record.excerpt}
                    </p>
                  )}
                  {!record.archivedAt && (
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <label className="text-xs">
                        Evidence status
                        <select
                          aria-label={`Evidence status for ${record.label}`}
                          value={record.verificationStatus}
                          onChange={(event) =>
                            onEvidenceStatus(
                              record.id,
                              event.target.value as EvidenceVerificationStatus,
                            )
                          }
                          className="ml-2 rounded border border-neutral-300 bg-transparent px-2 py-1 dark:border-neutral-700"
                        >
                          {EVIDENCE_STATUSES.map((status) => (
                            <option key={status} value={status}>{status}</option>
                          ))}
                        </select>
                      </label>
                      <button
                        type="button"
                        onClick={() => onArchiveEvidence(record.id)}
                        className="rounded border border-neutral-300 px-2 py-1 text-xs dark:border-neutral-700"
                      >
                        Archive Evidence Record
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <p className="mt-2 text-xs text-neutral-500">
        Updated {new Date(item.updatedAt).toLocaleString()}
      </p>
      {item.variants && item.variants.length > 0 && (
        <div className="mt-3 border-t border-neutral-200 pt-3 dark:border-neutral-800">
          <h4 className="text-sm font-medium">Wording variants</h4>
          <ul className="mt-2 space-y-2">
            {item.variants.map((variant) => (
              <li
                key={variant.id}
                className="rounded-md bg-neutral-50 p-2 text-sm dark:bg-neutral-800"
              >
                <p>{variant.text}</p>
                <p className="mt-1 text-xs text-neutral-500">
                  {variant.status}
                  {variant.sourceDraftId ? ` · proposed from ${variant.sourceDraftId}` : ""}
                  {variant.status === "approved" &&
                    variant.approvedAt &&
                    variant.approvedBy
                    ? ` · approved by ${variant.approvedBy} at ${new Date(variant.approvedAt).toLocaleString()}`
                    : variant.status === "approved"
                      ? " · legacy approval needs review"
                      : ""}
                </p>
                {(variant.evidenceIds ?? []).some((id) => {
                  const record = evidenceRecords.find((entry) => entry.id === id);
                  return !record || Boolean(record.archivedAt);
                }) && (
                  <p role="status" className="mt-1 text-xs text-amber-700 dark:text-amber-300">
                    Supporting evidence is missing or archived and this variant cannot be presented as currently verified.
                  </p>
                )}
                {(variant.evidenceIds ?? []).length === 0 ? (
                  <p className="mt-1 text-xs text-neutral-500">
                    No Evidence Records linked; approval applies to wording and does not verify the claim.
                  </p>
                ) : (variant.evidenceIds ?? []).some((id) => {
                    const record = evidenceRecords.find((entry) => entry.id === id);
                    return record && record.verificationStatus !== "verified";
                  }) ? (
                  <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">
                    At least one supporting Evidence Record is not verified; wording approval does not verify the factual claim.
                  </p>
                ) : null}
                {(variant.evidenceIds ?? []).length > 0 && (
                  <ul className="mt-1 space-y-1 text-xs text-neutral-500">
                    {variant.evidenceIds?.map((evidenceId) => {
                      const record = evidenceRecords.find(
                        (entry) => entry.id === evidenceId,
                      );
                      return (
                        <li key={evidenceId}>
                          {record
                            ? `${record.label} · ${record.verificationStatus}${record.archivedAt ? " · archived" : ""}`
                            : `Missing Evidence Record: ${evidenceId}`}
                        </li>
                      );
                    })}
                  </ul>
                )}
                {variant.status === "proposed" && (
                  <button
                    type="button"
                    onClick={() => {
                      const approvedAt = new Date().toISOString();
                      onUpdate({
                        variants: item.variants?.map((entry) =>
                          entry.id === variant.id
                            ? {
                                ...entry,
                                status: "approved",
                                approvedAt,
                                approvedBy: "local-user",
                              }
                            : entry,
                        ),
                      });
                    }}
                    className="mt-2 rounded-md border border-neutral-300 px-2 py-1 text-xs dark:border-neutral-700"
                  >
                    Approve variant
                  </button>
                )}
                {variant.status === "approved" &&
                  (!variant.approvedAt || !variant.approvedBy) && (
                    <button
                      type="button"
                      onClick={() => {
                        const approvedAt = new Date().toISOString();
                        onUpdate({
                          variants: item.variants?.map((entry) =>
                            entry.id === variant.id
                              ? {
                                  ...entry,
                                  approvedAt,
                                  approvedBy: "local-user",
                                }
                              : entry,
                          ),
                        });
                      }}
                      className="mt-2 rounded-md border border-neutral-300 px-2 py-1 text-xs dark:border-neutral-700"
                    >
                      Confirm legacy approval
                    </button>
                  )}
                {variant.status === "approved" &&
                  variant.approvedAt &&
                  variant.approvedBy && (
                    <button
                      type="button"
                      disabled={(variant.evidenceIds ?? []).some((id) => {
                        const record = evidenceRecords.find((entry) => entry.id === id);
                        return !record || Boolean(record.archivedAt);
                      })}
                      onClick={() => {
                        setResumeText(variant.text);
                        setRelationship("copy");
                        setSelectedVariantId(variant.id);
                      }}
                      className="ml-2 mt-2 rounded-md border border-neutral-300 px-2 py-1 text-xs disabled:opacity-50 dark:border-neutral-700"
                    >
                      Use approved wording
                    </button>
                  )}
                {variant.status !== "archived" && (
                  <button
                    type="button"
                    onClick={() =>
                      onUpdate({
                        variants: item.variants?.map((entry) =>
                          entry.id === variant.id
                            ? { ...entry, status: "archived" }
                            : entry,
                        ),
                      })
                    }
                    className="ml-2 mt-2 rounded-md border border-neutral-300 px-2 py-1 text-xs dark:border-neutral-700"
                  >
                    Archive variant
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="mt-4 border-t border-neutral-200 pt-3 dark:border-neutral-800">
        <label className="block text-sm font-medium">
          Resume-specific wording
          <textarea
            value={resumeText}
            onChange={(event) => {
              setResumeText(event.target.value);
              setSelectedVariantId("");
            }}
            rows={2}
            className={INPUT_CLASS}
          />
        </label>
        <div className="mt-2 flex flex-wrap items-end gap-2">
          <label className="text-sm">
            Relationship
            <select
              value={relationship}
              onChange={(event) =>
                setRelationship(event.target.value as "copy" | "reference")
              }
              className={INPUT_CLASS}
            >
              <option value="copy">Copy wording</option>
              <option value="reference">Reference library item</option>
            </select>
          </label>
          <button
            type="button"
            onClick={() =>
              onInsert(item, resumeText, relationship, selectedVariantId || undefined)
            }
            className="rounded-md border border-neutral-300 px-3 py-2 text-sm hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-800"
          >
            Add to resume
          </button>
        </div>
      </div>
    </article>
  );
}

function EditableList({
  label,
  values,
  onChange,
}: {
  label: string;
  values: string[];
  onChange: (values: string[]) => void;
}) {
  return (
    <Field label={`${label} (comma-separated)`}>
      <input
        value={values.join(", ")}
        onChange={(event) => onChange(parseList(event.target.value))}
        className={INPUT_CLASS}
      />
    </Field>
  );
}

function Field({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <label className="block text-sm font-medium">
      {label}
      {children}
    </label>
  );
}

function parseList(value: string): string[] {
  return value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function getTargetSection(type: CareerLibraryItemType): ResumeSectionId {
  switch (type) {
    case "experience":
      return "experience";
    case "accomplishment":
      return "experience";
    case "project":
      return "projects";
    case "skill":
      return "skills";
    case "summary":
      return "summary";
    case "education":
      return "education";
    case "certification":
      return "certifications";
  }
}

function downloadText(filename: string, content: string, type: string): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
