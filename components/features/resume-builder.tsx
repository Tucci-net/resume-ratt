"use client";

import { useEffect, useRef, useState } from "react";
import type { ChangeEvent } from "react";
import {
  AlertCircle,
  Check,
  Download,
  Eye,
  EyeOff,
  Printer,
  RotateCcw,
  Upload,
  X,
} from "lucide-react";
import { pdf } from "@react-pdf/renderer";
import { z } from "zod";
import { AccordionSection } from "@/components/features/accordion-section";
import { AtsSafePreview } from "@/components/features/ats-safe-preview";
import { CareerLibraryPanel } from "@/components/features/career-library-panel";
import { JobRequirementsPanel } from "@/components/features/job-requirements-panel";
import { ResumeContentEditor } from "@/components/features/resume-content-editor";
import { ResumeDocument } from "@/components/features/resume-document";
import { ResumePdfDocument } from "@/components/features/resume-pdf-document";
import { SnapshotApplicationHandoff } from "@/components/features/snapshot-application-handoff";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { useResumeDrafts } from "@/hooks/use-resume-drafts";
import { useCareerLibrary } from "@/hooks/use-career-library";
import {
  DEFAULT_RESUME_DESIGN,
  INITIAL_RESUME,
  RESUME_FONTS,
} from "@/lib/resume/model";
import { DiscoveryJobSchema } from "@/lib/job-discovery/model";
import type { DiscoveryJob } from "@/lib/job-discovery/model";
import type {
  ResumeContent,
  ResumeFontOption,
  ResumeSnapshot,
  ResumeSectionConfig,
} from "@/lib/resume/model";
import {
  getStaleResumeReferences,
  updateDraftPresentationReferences,
} from "@/lib/resume/lifecycle";
import {
  isSupportedTtf,
  MAX_TTF_FILE_SIZE,
} from "@/lib/resume/font-validation";
import {
  hasResumeSectionContent,
  moveResumeSection,
  resetResumeSectionOrder,
  RESUME_SECTION_LABELS,
  setResumeSectionVisibility,
} from "@/lib/resume/sections";
import {
  createResumeExportFilename,
  serializeResumeJson,
  serializeResumeMarkdown,
  serializeResumePlainText,
} from "@/lib/resume/export";
import {
  applyLocalWorkspaceRestore,
  createLocalWorkspaceRestorePlan,
  parseLocalWorkspaceBackup,
  readLocalWorkspaceForRestore,
  serializeLocalWorkspaceBackup,
} from "@/lib/workspace-backup";
import type { LocalWorkspaceRestorePlan } from "@/lib/workspace-backup";

type UploadedFont = ResumeFontOption & {
  fontFace: FontFace;
  objectUrl: string;
};

const SLIDER_CLASS =
  "mt-2 w-full accent-blue-600";
const INPUT_CLASS =
  "mt-1.5 w-full rounded-md border border-neutral-300 bg-transparent px-3 py-2 text-sm outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 dark:border-neutral-700";

export function ResumeBuilder() {
  const careerLibrary = useCareerLibrary();
  const {
    store,
    activeDraft,
    isLoaded,
    recoveryRequired,
    recoveryError,
    warnings,
    saveError,
    status,
    saveNow,
    setResume: setDraftResume,
    submitActiveDraft,
    setDesign,
    setSections,
    selectDraft,
    createDraft,
    duplicateActiveDraft,
    renameActiveDraft,
    deleteActiveDraft,
    startFreshAfterRecovery,
  } = useResumeDrafts();
  const [draftNameInput, setDraftNameInput] = useState("");
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
  const [uploadedFonts, setUploadedFonts] = useState<UploadedFont[]>([]);
  const uploadedFontsRef = useRef<UploadedFont[]>([]);
  const [fontError, setFontError] = useState("");
  const [isUploadingFont, setIsUploadingFont] = useState(false);
  const [backupError, setBackupError] = useState("");
  const [restoreError, setRestoreError] = useState("");
  const [restorePlan, setRestorePlan] =
    useState<LocalWorkspaceRestorePlan | null>(null);
  const [restoreSource, setRestoreSource] = useState<{
    imported: ReturnType<typeof parseLocalWorkspaceBackup>;
    current: ReturnType<typeof readLocalWorkspaceForRestore>;
  } | null>(null);
  const [draftsImportedAsNew, setDraftsImportedAsNew] = useState<string[]>([]);
  const [targetApplicationId, setTargetApplicationId] = useState("");
  const [selectedJobId, setSelectedJobId] = useState("");
  const [requestedDraftId, setRequestedDraftId] = useState("");
  const [tailoringDraftId, setTailoringDraftId] = useState("");
  const [selectedJob, setSelectedJob] = useState<DiscoveryJob | null>(null);
  const [selectedJobError, setSelectedJobError] = useState("");
  const [snapshotError, setSnapshotError] = useState("");
  const [snapshotSuccess, setSnapshotSuccess] = useState<{ id: string; created: boolean } | null>(null);
  const [snapshotSaving, setSnapshotSaving] = useState(false);
  const [exportError, setExportError] = useState("");
  const [selectedSnapshotId, setSelectedSnapshotId] = useState("");
  const snapshotBusy = useRef(false);
  const googleFontReady = useRef<Promise<void>>(Promise.resolve());
  const restoredDraftSelection = useRef(false);
  const resume = activeDraft?.resume ?? INITIAL_RESUME;
  const staleReferences = getStaleResumeReferences(
    resume,
    careerLibrary.items,
  );
  const staleDraftIds = new Set(
    store.drafts
      .filter(
        (draft) =>
          getStaleResumeReferences(draft.resume, careerLibrary.items).length > 0,
      )
      .map((draft) => draft.id),
  );
  const design = activeDraft?.design ?? DEFAULT_RESUME_DESIGN;
  const sections = activeDraft?.sections ?? [];
  const selectedFont =
    RESUME_FONTS.find((font) => font.id === design.fontFamily) ??
    uploadedFonts.find((font) => font.id === design.fontFamily) ??
    RESUME_FONTS[0]!;

  function setResume(
    action: Parameters<typeof setDraftResume>[0],
  ) {
    setDraftResume((current) => {
      const updated =
        typeof action === "function" ? action(current) : action;
      return updateDraftPresentationReferences(current, updated);
    });
  }

  function submitResume() {
    if (snapshotBusy.current) return;
    snapshotBusy.current = true;
    setSnapshotSaving(true);
    setSnapshotSuccess(null);
    setSnapshotError("");
    try {
      if (selectedJobId && (!selectedJob || activeDraft?.id !== tailoringDraftId)) {
        throw new Error("Create or select the job-specific Working Draft before saving its snapshot.");
      }
      const result = submitActiveDraft(
        selectedJobId || targetApplicationId,
        careerLibrary.items,
        careerLibrary.artifactReferences,
      );
      setSelectedSnapshotId(result.snapshot.id);
      setSnapshotSuccess({ id: result.snapshot.id, created: result.created });
    } catch (error) {
      setSnapshotError(
        error instanceof Error ? error.message : "The resume snapshot could not be saved.",
      );
    } finally {
      snapshotBusy.current = false;
      setSnapshotSaving(false);
    }
  }

  useEffect(() => {
    setDraftNameInput(activeDraft?.name ?? "");
  }, [activeDraft?.id, activeDraft?.name]);

  useEffect(() => {
    const parameters = new URLSearchParams(window.location.search);
    const jobId = parameters.get("jobId");
    const draftId = parameters.get("draftId");
    if (!jobId) return;

    setSelectedJobId(jobId);
    if (draftId) setRequestedDraftId(draftId);
    let cancelled = false;
    void fetch(`/api/job-discovery?jobId=${encodeURIComponent(jobId)}`, {
      cache: "no-store",
    })
      .then(async (response) => {
        const payload: unknown = await response.json();
        if (!response.ok) {
          const message = z.object({ error: z.string() }).safeParse(payload);
          throw new Error(message.success ? message.data.error : `Job lookup failed (${response.status}).`);
        }
        return DiscoveryJobSchema.parse(payload);
      })
      .then((job) => {
        if (job.id !== jobId) throw new Error("The resolved posting does not match the selected job ID.");
        if (!cancelled) setSelectedJob(job);
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setSelectedJobError(error instanceof Error ? error.message : "The selected job could not be loaded.");
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!isLoaded || !requestedDraftId || restoredDraftSelection.current) return;
    restoredDraftSelection.current = true;
    if (!store.drafts.some((draft) => draft.id === requestedDraftId)) {
      setSelectedJobError("The job-specific Working Draft in this link is not available in this browser.");
      return;
    }
    setTailoringDraftId(requestedDraftId);
    if (activeDraft?.id !== requestedDraftId) selectDraft(requestedDraftId);
  }, [activeDraft?.id, isLoaded, requestedDraftId, selectDraft, store.drafts]);

  function createJobSpecificDraft() {
    if (!selectedJob) return;
    const draftId = duplicateActiveDraft(
      selectedJob.companyName ? `${selectedJob.companyName} - ${selectedJob.title}` : selectedJob.title,
    );
    setTailoringDraftId(draftId);
    restoredDraftSelection.current = true;
    const parameters = new URLSearchParams(window.location.search);
    parameters.set("jobId", selectedJob.id);
    parameters.set("draftId", draftId);
    window.history.replaceState(null, "", `${window.location.pathname}?${parameters.toString()}`);
  }

  useEffect(() => {
    uploadedFontsRef.current = uploadedFonts;
  }, [uploadedFonts]);

  useEffect(
    () => () => {
      uploadedFontsRef.current.forEach((font) => {
        document.fonts.delete(font.fontFace);
        URL.revokeObjectURL(font.objectUrl);
      });
    },
    [],
  );

  useEffect(() => {
    if (!selectedFont.googleFontsUrl) {
      googleFontReady.current = Promise.resolve();
      return;
    }

    const preconnect = document.createElement("link");
    preconnect.rel = "preconnect";
    preconnect.href = "https://fonts.googleapis.com";
    const fontPreconnect = document.createElement("link");
    fontPreconnect.rel = "preconnect";
    fontPreconnect.href = "https://fonts.gstatic.com";
    fontPreconnect.crossOrigin = "anonymous";
    const stylesheet = document.createElement("link");
    stylesheet.rel = "stylesheet";
    stylesheet.href = selectedFont.googleFontsUrl;

    googleFontReady.current = new Promise((resolve) => {
      stylesheet.onload = () => resolve();
      stylesheet.onerror = () => {
        setFontError(
          `${selectedFont.name} could not be loaded. A system fallback will be used.`,
        );
        resolve();
      };
    });
    document.head.append(preconnect, fontPreconnect, stylesheet);

    return () => {
      preconnect.remove();
      fontPreconnect.remove();
      stylesheet.remove();
      googleFontReady.current = Promise.resolve();
    };
  }, [selectedFont]);

  async function uploadFont(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;

    setFontError("");
    setIsUploadingFont(true);
    let objectUrl: string | undefined;

    try {
      const signature = new Uint8Array(await file.slice(0, 4).arrayBuffer());
      if (!isSupportedTtf(file.name, file.size, signature)) {
        throw new Error(
          `Choose a valid .ttf font file smaller than ${MAX_TTF_FILE_SIZE / 1024 / 1024} MB.`,
        );
      }
      if (typeof FontFace === "undefined" || !document.fonts) {
        throw new Error("Custom fonts are not supported by this browser.");
      }

      const id = `custom-${crypto.randomUUID()}`;
      const name = file.name.replace(/\.ttf$/i, "").trim() || "Custom font";
      const fontFaceFamily = `ResumeRatt-${id}`;
      const fontObjectUrl = URL.createObjectURL(file);
      objectUrl = fontObjectUrl;
      const fontFace = new FontFace(fontFaceFamily, `url("${fontObjectUrl}")`);
      await fontFace.load();
      document.fonts.add(fontFace);

      setUploadedFonts((current) => [
        ...current,
        {
          id,
          name,
          category: "Sans serif",
          fontFaceFamily,
          cssFamily: `"${fontFaceFamily}", sans-serif`,
          googleFontsUrl: "",
          fontFace,
          objectUrl: fontObjectUrl,
        },
      ]);
      setDesign((current) => ({ ...current, fontFamily: id }));
    } catch (error) {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      setFontError(
        error instanceof Error &&
          (error.message.startsWith("Choose a valid .ttf") ||
            error.message === "Custom fonts are not supported by this browser.")
          ? error.message
          : "This font could not be loaded. Check that it is a valid, supported .ttf file.",
      );
    } finally {
      setIsUploadingFont(false);
    }
  }

  function removeUploadedFont(font: UploadedFont) {
    document.fonts.delete(font.fontFace);
    URL.revokeObjectURL(font.objectUrl);
    setUploadedFonts((current) =>
      current.filter((uploadedFont) => uploadedFont.id !== font.id),
    );
    if (design.fontFamily === font.id) {
      setDesign((current) => ({
        ...current,
        fontFamily: DEFAULT_RESUME_DESIGN.fontFamily,
      }));
    }
  }

  async function printResume() {
    await googleFontReady.current;
    await document.fonts.load(
      `${design.bodyFontSize}pt "${selectedFont.fontFaceFamily}"`,
    );
    await document.fonts.ready;
    window.print();
  }

  function saveResume() {
    saveNow();
  }

  function exportLocalWorkspaceBackup() {
    try {
      if (recoveryRequired || careerLibrary.recoveryRequired) {
        throw new Error(
          "The local workspace backup could not be created because saved data needs recovery. Existing browser data was preserved.",
        );
      }
      const serialized = serializeLocalWorkspaceBackup(
        {
          version: 3,
          items: careerLibrary.items,
          evidenceRecords: careerLibrary.evidenceRecords,
          artifactReferences: careerLibrary.artifactReferences,
        },
        store,
      );
      downloadFile(
        new Blob([serialized], { type: "application/json;charset=utf-8" }),
        "resume-ratt-local-workspace-v1.json",
      );
      setBackupError("");
    } catch (error) {
      setBackupError(
        error instanceof Error
          ? error.message
          : "The local workspace backup could not be created.",
      );
    }
  }

  async function previewLocalWorkspaceRestore(
    event: ChangeEvent<HTMLInputElement>,
  ) {
    const file = event.target.files?.[0];
    event.target.value = "";
    setRestorePlan(null);
    if (!file) return;

    try {
      prepareLocalWorkspaceRestore(await file.text());
    } catch (error) {
      setRestoreError(
        error instanceof Error
          ? error.message
          : "The workspace backup could not be validated.",
      );
    }
  }

  function prepareLocalWorkspaceRestore(contents: string) {
    setRestorePlan(null);
    if (recoveryRequired || careerLibrary.recoveryRequired || !isLoaded || !careerLibrary.isLoaded) {
      throw new Error(
        "Restore is unavailable while saved data is loading or needs recovery. Existing browser data was preserved.",
      );
    }
    const imported = parseLocalWorkspaceBackup(contents);
    const current = readLocalWorkspaceForRestore(window.localStorage);
    setRestoreSource({ imported, current });
    setDraftsImportedAsNew([]);
    setRestorePlan(createLocalWorkspaceRestorePlan(
      current.careerLibrary, current.resumeDrafts, imported, current.baseline,
    ));
    setRestoreError("");
  }

  function toggleDraftImportedAsNew(draftId: string, approved: boolean) {
    if (!restoreSource) return;
    const next = approved
      ? [...new Set([...draftsImportedAsNew, draftId])]
      : draftsImportedAsNew.filter((id) => id !== draftId);
    setDraftsImportedAsNew(next);
    setRestorePlan(createLocalWorkspaceRestorePlan(
      restoreSource.current.careerLibrary,
      restoreSource.current.resumeDrafts,
      restoreSource.imported,
      restoreSource.current.baseline,
      { importConflictingDraftsAsNew: next },
    ));
  }

  function applyWorkspaceRestore() {
    if (!restorePlan) return;
    try {
      applyLocalWorkspaceRestore(window.localStorage, restorePlan);
      window.location.reload();
    } catch (error) {
      setRestoreError(
        error instanceof Error
          ? error.message
          : "The workspace backup could not be restored.",
      );
      setRestorePlan(null);
    }
  }

  async function exportResume(
    source: {
      name: string;
      revision?: number;
      updatedAt?: string;
      content: ResumeContent;
      design: typeof design;
      sections: ResumeSectionConfig[];
    },
    format: "pdf" | "markdown" | "text" | "json",
  ) {
    try {
      const baseName = source.name || "resume";
      if (format === "pdf") {
        const blob = await pdf(
          <ResumePdfDocument
            resume={source.content}
            sections={source.sections}
            design={source.design}
          />,
        ).toBlob();
        downloadFile(
          blob,
          createResumeExportFilename(baseName, "pdf"),
        );
      } else {
        const serialized =
          format === "markdown"
            ? serializeResumeMarkdown(source)
            : format === "text"
              ? serializeResumePlainText(source)
              : serializeResumeJson(source);
        const extension =
          format === "markdown" ? "md" : format === "text" ? "txt" : "json";
        const mimeType =
          format === "markdown"
            ? "text/markdown"
            : format === "text"
              ? "text/plain"
              : "application/json";
        downloadFile(
          new Blob([serialized], { type: `${mimeType};charset=utf-8` }),
          createResumeExportFilename(baseName, extension),
        );
      }
      setExportError("");
    } catch (error) {
      setExportError(
        error instanceof Error
          ? error.message
          : "The résumé export could not be created.",
      );
    }
  }

  function exportSnapshot(
    snapshot: ResumeSnapshot,
    format: "pdf" | "markdown" | "text" | "json",
  ) {
    void exportResume(
      {
        name: snapshot.draftName,
        updatedAt: snapshot.submittedAt,
        content: cloneSnapshotContent(snapshot.content),
        design: structuredClone(snapshot.design),
        sections: snapshot.sections.map((section) => ({ ...section })),
      },
      format,
    );
  }

  if (recoveryRequired) {
    return (
      <main className="mx-auto w-full max-w-2xl px-4 py-12 sm:px-6">
        <section
          role="alert"
          className="rounded-xl border border-amber-300 bg-amber-50 p-6 text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100"
        >
          <h1 className="text-xl font-semibold">Saved drafts need attention</h1>
          <p className="mt-2 text-sm">{recoveryError}</p>
          <p className="mt-2 text-sm">
            The saved data has not been overwritten. Starting fresh replaces it
            with a new blank draft.
          </p>
          <button
            type="button"
            onClick={startFreshAfterRecovery}
            className="mt-4 rounded-md bg-amber-950 px-4 py-2 text-sm font-medium text-white dark:bg-amber-100 dark:text-amber-950"
          >
            Start with a blank draft
          </button>
        </section>
      </main>
    );
  }

  if (!activeDraft) {
    return (
      <main className="resume-builder-main mx-auto w-full max-w-[1440px] px-4 py-8 sm:px-6 lg:px-8">
        <p role="status">No active resume draft is available.</p>
      </main>
    );
  }

  return (
    <main
      className="mx-auto w-full max-w-[1440px] px-4 py-8 sm:px-6 lg:px-8"
      inert={!isLoaded || !careerLibrary.isLoaded}
      aria-busy={!isLoaded || !careerLibrary.isLoaded}
    >
      <div className="resume-builder-header mb-6">
        {selectedJobId && (
          <section
            aria-label="Selected job"
            className="mb-5 rounded-lg border border-blue-200 bg-blue-50/50 p-4 text-sm dark:border-blue-900 dark:bg-blue-950/20"
          >
            <p className="font-medium text-blue-800 dark:text-blue-200">Selected job</p>
            {selectedJobError ? (
              <p role="alert" className="mt-2">{selectedJobError}</p>
            ) : selectedJob ? (
              <>
                <h2 className="mt-2 text-lg font-semibold">{selectedJob.companyName ?? "Employer not provided"} · {selectedJob.title}</h2>
                <p className="mt-1">Source: {selectedJob.sourceKind === "pasted" ? "Pasted by you" : selectedJob.sourceKind === "url" ? `Imported from Greenhouse URL (retrieved ${selectedJob.urlImport.retrievedAt})` : `${selectedJob.sourceId} (${selectedJob.providerId})`}</p>
                <p className="mt-1 break-all">Job ID: <code>{selectedJob.id}</code></p>
                <div className="mt-3 whitespace-pre-wrap border-t border-blue-200 pt-3 dark:border-blue-900">
                  <p className="font-medium">Available job description</p>
                  <p className="mt-1 break-words">{selectedJob.description || "No job description was included in this posting."}</p>
                </div>
                <JobRequirementsPanel job={selectedJob} items={careerLibrary.items} evidenceRecords={careerLibrary.evidenceRecords} />
                {tailoringDraftId === activeDraft.id ? (
                  <p role="status" className="mt-3">Job-specific Working Draft: {activeDraft.name}</p>
                ) : (
                  <div className="mt-3">
                    <button
                      type="button"
                      onClick={createJobSpecificDraft}
                      disabled={!isLoaded || !selectedJob}
                      className="rounded-md bg-blue-700 px-3 py-2 font-medium text-white hover:bg-blue-800 disabled:opacity-50"
                    >
                      Create job-specific draft
                    </button>
                    <p className="mt-2 text-xs text-neutral-600 dark:text-neutral-300">
                      Creates a separate copy of the active draft. The original remains unchanged.
                    </p>
                  </div>
                )}
              </>
            ) : (
              <p role="status" className="mt-2">Loading selected job…</p>
            )}
          </section>
        )}
        <div>
          <p className="text-sm font-medium text-blue-600 dark:text-blue-400">
            Working Draft
          </p>
          <h1 className="mt-1 text-3xl font-semibold tracking-tight">
            Make your next move.
          </h1>
          <p className="mt-2 text-sm text-neutral-500 dark:text-neutral-400">
            Edit your details and see your resume take shape as you go.
          </p>
        </div>
        <div className="mt-5 flex flex-wrap items-end gap-3">
          <label className="min-w-[12rem] flex-1 text-sm font-medium">
            Resume draft
            <select
              aria-label="Resume draft"
              value={store.activeDraftId}
              onChange={(event) => selectDraft(event.target.value)}
              className={INPUT_CLASS}
            >
              {store.drafts.map((draft) => (
                <option key={draft.id} value={draft.id}>
                  {draft.name}
                  {staleDraftIds.has(draft.id) ? " · Career evidence changed" : ""}
                </option>
              ))}
            </select>
          </label>
          <label className="min-w-[12rem] flex-1 text-sm font-medium">
            Draft name
            <input
              aria-label="Draft name"
              value={draftNameInput}
              maxLength={100}
              onChange={(event) => setDraftNameInput(event.target.value)}
              className={INPUT_CLASS}
            />
          </label>
          <button
            type="button"
            onClick={() => renameActiveDraft(draftNameInput)}
            className="rounded-md border border-neutral-300 px-3 py-2 text-sm hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-800"
          >
            Rename
          </button>
          <button
            type="button"
            onClick={() => duplicateActiveDraft()}
            className="rounded-md border border-neutral-300 px-3 py-2 text-sm hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-800"
          >
            Duplicate
          </button>
          <button
            type="button"
            onClick={() =>
              createDraft(
                `Resume ${new Date().toLocaleDateString(undefined, {
                  month: "short",
                  day: "numeric",
                })}`,
              )
            }
            className="rounded-md border border-neutral-300 px-3 py-2 text-sm hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-800"
          >
            New draft
          </button>
          <button
            type="button"
            onClick={() => setIsDeleteDialogOpen(true)}
            className="rounded-md border border-red-300 px-3 py-2 text-sm text-red-700 hover:bg-red-50 dark:border-red-900 dark:text-red-300 dark:hover:bg-red-950/30"
          >
            Delete
          </button>
          <button
            type="button"
            onClick={saveResume}
            disabled={!isLoaded || status === "saving"}
            className="rounded-md bg-black px-4 py-2.5 text-sm font-medium text-white hover:bg-neutral-800 disabled:opacity-50 dark:bg-white dark:text-black dark:hover:bg-neutral-200"
          >
            Save
          </button>
        </div>
        <div className="mt-4 grid gap-3 lg:grid-cols-2">
          <section
            aria-label="Export Resume"
            className="rounded-lg border border-neutral-200 p-4 dark:border-neutral-800"
          >
            <h2 className="font-semibold">Export Resume</h2>
            <p className="mt-1 text-xs text-neutral-500">
              Presentation downloads for the selected Working Draft only.
              Markdown can be re-imported for review; JSON is not a backup.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() =>
                  void exportResume(
                    {
                      name: activeDraft.name,
                      revision: activeDraft.revision,
                      updatedAt: activeDraft.updatedAt,
                      content: resume,
                      design,
                      sections,
                    },
                    "pdf",
                  )
                }
                className="inline-flex items-center gap-2 rounded-md border border-neutral-300 px-3 py-2 text-sm dark:border-neutral-700"
              >
                <Download className="h-4 w-4" />
                PDF
              </button>
              <button
                type="button"
                onClick={() =>
                  void exportResume(
                    {
                      name: activeDraft.name,
                      revision: activeDraft.revision,
                      updatedAt: activeDraft.updatedAt,
                      content: resume,
                      design,
                      sections,
                    },
                    "markdown",
                  )
                }
                className="rounded-md border border-neutral-300 px-3 py-2 text-sm dark:border-neutral-700"
              >
                Markdown
              </button>
              <button
                type="button"
                onClick={() =>
                  void exportResume(
                    {
                      name: activeDraft.name,
                      revision: activeDraft.revision,
                      updatedAt: activeDraft.updatedAt,
                      content: resume,
                      design,
                      sections,
                    },
                    "text",
                  )
                }
                className="rounded-md border border-neutral-300 px-3 py-2 text-sm dark:border-neutral-700"
              >
                Plain Text
              </button>
              <button
                type="button"
                onClick={() =>
                  void exportResume(
                    {
                      name: activeDraft.name,
                      revision: activeDraft.revision,
                      updatedAt: activeDraft.updatedAt,
                      content: resume,
                      design,
                      sections,
                    },
                    "json",
                  )
                }
                className="rounded-md border border-neutral-300 px-3 py-2 text-sm dark:border-neutral-700"
              >
                JSON
              </button>
            </div>
          </section>
          <section
            aria-label="Print"
            className="rounded-lg border border-neutral-200 p-4 dark:border-neutral-800"
          >
            <h2 className="font-semibold">Print</h2>
            <p className="mt-1 text-xs text-neutral-500">
              Opens a clean print view containing only the résumé. Browser
              headers and footers may depend on print settings.
            </p>
            <button
              type="button"
              onClick={printResume}
              className="mt-3 inline-flex items-center gap-2 rounded-md border border-neutral-300 px-3 py-2 text-sm dark:border-neutral-700"
            >
              <Printer className="h-4 w-4" />
              Clean Print View
            </button>
          </section>
        </div>
        <section
          aria-label="Local Workspace Backup"
          className="mt-4 rounded-lg border border-neutral-200 p-4 dark:border-neutral-800"
        >
          <h2 className="font-semibold">Local Workspace Backup</h2>
          <p className="mt-1 text-xs text-neutral-500">
            Export Career Library data, Working Drafts, and Submitted Snapshots
            as a versioned JSON archive. It excludes Career Profile, Search
            Preferences, Job Discovery data, credentials, and uploaded font
            files. Import validates and previews a merge-only restore; existing
            IDs are preserved when records conflict.
          </p>
          <button
            type="button"
            onClick={exportLocalWorkspaceBackup}
            disabled={!isLoaded || !careerLibrary.isLoaded}
            className="mt-3 inline-flex items-center gap-2 rounded-md border border-neutral-300 px-3 py-2 text-sm disabled:opacity-50 dark:border-neutral-700"
          >
            <Download className="h-4 w-4" />
            Export Local Workspace Backup
          </button>
          <label className="ml-2 inline-flex cursor-pointer items-center gap-2 rounded-md border border-neutral-300 px-3 py-2 text-sm dark:border-neutral-700">
            <Upload className="h-4 w-4" />
            Import Local Workspace Backup
            <input
              type="file"
              accept=".json,application/json"
              aria-label="Local workspace backup file"
              onChange={(event) => void previewLocalWorkspaceRestore(event)}
              disabled={
                !isLoaded ||
                !careerLibrary.isLoaded ||
                recoveryRequired ||
                careerLibrary.recoveryRequired
              }
              className="sr-only"
            />
          </label>
          {backupError && (
            <p role="alert" className="mt-2 text-sm text-red-600">
              {backupError}
            </p>
          )}
          {restoreError && (
            <p role="alert" className="mt-2 text-sm text-red-600">
              {restoreError}
            </p>
          )}
          {restorePlan && (
            <section
              aria-label="Restore Preview"
              className="mt-4 rounded-md border border-blue-300 bg-blue-50/50 p-4 text-sm dark:border-blue-900 dark:bg-blue-950/20"
            >
              <h3 className="font-medium">Restore Preview</h3>
              <p className="mt-1 text-neutral-600 dark:text-neutral-300">
                This adds missing IDs only. Existing records and snapshots are
                kept when IDs conflict; nothing is overwritten.
              </p>
              <ul className="mt-3 list-disc space-y-1 pl-5">
                <li>{restorePlan.counts.itemsAdded} Career Library items</li>
                <li>{restorePlan.counts.evidenceAdded} Evidence Records</li>
                <li>{restorePlan.counts.artifactsAdded} Artifact References</li>
                <li>{restorePlan.counts.draftsAdded} Working Drafts</li>
                <li>{restorePlan.counts.snapshotsAdded} Submitted Snapshots</li>
                <li>{restorePlan.counts.alreadyPresent} identical records already present (unchanged)</li>
                <li>{restorePlan.counts.conflicts} existing ID conflicts kept (imported record skipped)</li>
                <li>{restorePlan.missingReferents.length} referenced records missing from the workspace</li>
              </ul>
              {(restorePlan.skippedDrafts.length > 0 ||
                restorePlan.importedDraftsAsNew.length > 0) && (
                <fieldset
                  aria-label="Conflicting Working Drafts"
                  className="mt-3 rounded-md border border-amber-300 p-3 dark:border-amber-800"
                >
                  <legend className="px-1 font-medium">
                    Working Drafts that conflict with existing IDs
                  </legend>
                  <p className="text-neutral-600 dark:text-neutral-300">
                    Unchecked drafts are skipped. Check one to import a copy
                    under a new ID and name; your current draft stays untouched
                    and the active draft does not change.
                  </p>
                  {[
                    ...restorePlan.skippedDrafts.map((draft) => ({
                      id: draft.id,
                      name: draft.name,
                      approved: false,
                    })),
                    ...restorePlan.importedDraftsAsNew.map((draft) => ({
                      id: draft.originalId,
                      name: draft.name,
                      approved: true,
                    })),
                  ].map((draft) => (
                    <label key={draft.id} className="mt-2 flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={draft.approved}
                        onChange={(event) =>
                          toggleDraftImportedAsNew(draft.id, event.target.checked)
                        }
                      />
                      Import &ldquo;{draft.name}&rdquo; ({draft.id}) as a new draft
                    </label>
                  ))}
                </fieldset>
              )}
              {restorePlan.conflicts.length > 0 && (
                <ul
                  aria-label="Restore ID conflicts"
                  className="mt-2 list-disc space-y-1 pl-5 text-amber-800 dark:text-amber-200"
                >
                  {restorePlan.conflicts.map((conflict) => (
                    <li key={conflict}>{conflict}</li>
                  ))}
                </ul>
              )}
              {restorePlan.importedDraftsAsNew.length > 0 && (
                <ul
                  aria-label="Drafts imported under new IDs"
                  className="mt-2 list-disc space-y-1 pl-5 text-green-800 dark:text-green-300"
                >
                  {restorePlan.importedDraftsAsNew.map((draft) => (
                    <li key={draft.newId}>
                      Working Draft &ldquo;{draft.originalId}&rdquo; will be added as &ldquo;{draft.newId}&rdquo;.
                    </li>
                  ))}
                </ul>
              )}
              {restorePlan.missingReferents.length > 0 && (
                <details className="mt-3" role="status">
                  <summary className="cursor-pointer font-medium">
                    Incomplete relationships: {restorePlan.missingReferents.length}{" "}
                    referenced record
                    {restorePlan.missingReferents.length === 1 ? " is" : "s are"} not
                    in the workspace. This backup does not contain everything it
                    refers to.
                  </summary>
                  <ul
                    aria-label="Missing referenced records"
                    className="mt-1 list-disc space-y-1 pl-5"
                  >
                    {restorePlan.missingReferents.map((warning) => (
                      <li key={warning}>{warning}</li>
                    ))}
                  </ul>
                </details>
              )}
              {restorePlan.warnings.length > 0 && (
                <div className="mt-3" role="status">
                  <p className="font-medium">
                    {restorePlan.warnings.length} relationship or portability
                    warning{restorePlan.warnings.length === 1 ? "" : "s"}:
                  </p>
                  <ul className="mt-1 list-disc space-y-1 pl-5">
                    {restorePlan.warnings.map((warning, index) => (
                      <li key={`${index}-${warning}`}>{warning}</li>
                    ))}
                  </ul>
                </div>
              )}
              <div className="mt-4 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={applyWorkspaceRestore}
                  className="rounded-md bg-blue-700 px-3 py-2 font-medium text-white hover:bg-blue-800"
                >
                  Apply merge-only restore
                </button>
                <button
                  type="button"
                  onClick={() => setRestorePlan(null)}
                  className="rounded-md border border-neutral-300 px-3 py-2 dark:border-neutral-700"
                >
                  Cancel restore
                </button>
              </div>
            </section>
          )}
        </section>
        {exportError && (
          <p role="alert" className="mt-2 text-sm text-red-600">
            {exportError}
          </p>
        )}
        <div className="mt-4 flex flex-wrap items-end gap-3 rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
          {selectedJobId ? (
            <p className="min-w-[14rem] flex-1 text-sm">
              Snapshot target job ID: <code className="break-all">{selectedJobId}</code>
            </p>
          ) : (
            <label className="min-w-[14rem] flex-1 text-sm font-medium">
              Target job / application ID
              <input
                aria-label="Target job or application ID"
                value={targetApplicationId}
                onChange={(event) => setTargetApplicationId(event.target.value)}
                className={INPUT_CLASS}
                placeholder="Application identifier"
              />
            </label>
          )}
          <button
            type="button"
            onClick={submitResume}
            disabled={snapshotSaving || Boolean(selectedJobId && (!selectedJob || activeDraft.id !== tailoringDraftId))}
            className="rounded-md border border-blue-600 bg-blue-600 px-3 py-2 text-sm font-medium text-white hover:bg-blue-700"
          >
            Create Submitted Snapshot
          </button>
          <span className="text-xs text-neutral-500">
            Saves an immutable resume snapshot; it does not submit an application. The Working Draft stays editable.
          </span>
          {snapshotSuccess && (
            <p role="status" aria-live="polite" className="w-full text-sm text-green-700 dark:text-green-400">
              {snapshotSuccess.created ? "Submitted Snapshot created" : "Unchanged snapshot already existed; reused it"}:
              {" "}<code>{snapshotSuccess.id}</code>. The snapshot is saved in this browser; your Working Draft remains editable.
            </p>
          )}
          {snapshotError && (
            <p role="alert" className="w-full text-sm text-red-600">
              {snapshotError}
            </p>
          )}
        </div>
        {snapshotSuccess && selectedJobId && store.snapshots
          .filter((snapshot) => snapshot.id === snapshotSuccess.id && snapshot.targetApplicationId === selectedJobId)
          .map((snapshot) => <SnapshotApplicationHandoff key={snapshot.id} jobId={selectedJobId} snapshot={snapshot} />)}
        {staleReferences.length > 0 && (
          <p
            role="status"
            className="mt-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100"
          >
            Canonical Career Evidence changed for {staleReferences.length} linked
            item{staleReferences.length === 1 ? "" : "s"}. This Working Draft
            has not been rewritten.
          </p>
        )}
        <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-neutral-500 dark:text-neutral-400">
          <span role="status" aria-live="polite">
            {status === "loading"
              ? "Loading saved drafts…"
              : status === "saving"
                ? "Saving…"
                : status === "error"
                  ? "Not saved"
                  : "Saved in this browser"}
          </span>
          {isLoaded && activeDraft?.revision !== undefined && (
            <span>Working Draft revision {activeDraft.revision}</span>
          )}
          {isLoaded && activeDraft?.updatedAt && (
            <span>
              Last edited {new Date(activeDraft.updatedAt).toLocaleString()}
            </span>
          )}
          {saveError && <span role="alert">{saveError}</span>}
          {warnings.map((warning) => (
            <span key={warning} role="status">
              {warning}
            </span>
          ))}
        </div>
      </div>

      <div className="resume-builder-layout grid min-w-0 items-start gap-6 xl:grid-cols-2">
        <section
          className="resume-editor-panel min-w-0"
          aria-label="Resume editor"
        >
          <div className="resume-editor-surface">
            <ResumeContentEditor resume={resume} setResume={setResume} />
            <div className="resume-editor-section px-5 py-5 sm:px-6">
              <SectionControls
                resume={resume}
                sections={sections}
                onChange={setSections}
              />
            </div>
            <div className="resume-editor-section px-5 py-5 sm:px-6">
              <AccordionSection
                title={
                  <span className="flex items-center justify-between gap-3">
                    <span className="text-lg font-semibold">Design</span>
                    <span className="text-sm font-normal text-neutral-500 dark:text-neutral-400">
                      Typography
                    </span>
                  </span>
                }
                description="Customize the look of your resume."
              >
                <div className="space-y-5 pt-5">
                <p
                  className="rounded-md bg-neutral-100 px-3 py-2 text-sm dark:bg-neutral-800"
                  style={{ fontFamily: selectedFont.cssFamily }}
                  aria-live="polite"
                >
                  {selectedFont.name} · The quick brown fox
                </p>
                <label className="block text-sm font-medium">
                  Font family
                  <select
                    value={design.fontFamily}
                    onChange={(event) => {
                      setFontError("");
                      setDesign((current) => ({
                        ...current,
                        fontFamily: event.target.value,
                      }));
                    }}
                    className={INPUT_CLASS}
                  >
                    {(["Sans serif", "Serif"] as const).map((category) => (
                      <optgroup key={category} label={category}>
                        {RESUME_FONTS.filter(
                          (font) => font.category === category,
                        ).map((font) => (
                          <option
                            key={font.id}
                            value={font.id}
                            style={{ fontFamily: font.cssFamily }}
                          >
                            {font.name}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                    {uploadedFonts.length > 0 && (
                      <optgroup label="Uploaded fonts">
                        {uploadedFonts.map((font) => (
                          <option
                            key={font.id}
                            value={font.id}
                            style={{ fontFamily: font.cssFamily }}
                          >
                            Local · {font.name}
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                </label>
                <div className="grid gap-4 sm:grid-cols-2">
                  <DesignSlider
                    label="Body font size"
                    value={design.bodyFontSize}
                    min={9}
                    max={12}
                    step={0.5}
                    displayValue={`${design.bodyFontSize} pt`}
                    onChange={(bodyFontSize) =>
                      setDesign((current) => ({ ...current, bodyFontSize }))
                    }
                  />
                  <DesignSlider
                    label="Heading scale"
                    value={design.headingScale}
                    min={1.6}
                    max={2.4}
                    step={0.1}
                    displayValue={`${design.headingScale.toFixed(1)}×`}
                    onChange={(headingScale) =>
                      setDesign((current) => ({ ...current, headingScale }))
                    }
                  />
                  <DesignSlider
                    label="Line spacing"
                    value={design.lineHeight}
                    min={1.25}
                    max={1.65}
                    step={0.05}
                    displayValue={design.lineHeight.toFixed(2)}
                    onChange={(lineHeight) =>
                      setDesign((current) => ({ ...current, lineHeight }))
                    }
                  />
                  <DesignSlider
                    label="Section spacing"
                    value={design.sectionSpacing}
                    min={10}
                    max={30}
                    step={2}
                    displayValue={`${design.sectionSpacing} px`}
                    onChange={(sectionSpacing) =>
                      setDesign((current) => ({ ...current, sectionSpacing }))
                    }
                  />
                </div>
                <div className="border-t border-neutral-200 pt-4 dark:border-neutral-800">
                  <p className="text-sm font-medium">Custom font</p>
                  <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
                    Upload a TrueType .ttf file up to 10 MB. It stays in this
                    browser session.
                  </p>
                  <label className="mt-3 inline-flex cursor-pointer items-center gap-2 rounded-md border border-neutral-300 px-3 py-2 text-sm hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-800">
                    <Upload className="h-4 w-4" />
                    {isUploadingFont ? "Loading font…" : "Upload .ttf"}
                    <input
                      type="file"
                      accept=".ttf,font/ttf"
                      onChange={uploadFont}
                      disabled={isUploadingFont}
                      className="sr-only"
                    />
                  </label>
                  {fontError && (
                    <p
                      role="alert"
                      className="mt-3 flex items-start gap-2 text-sm text-red-600 dark:text-red-400"
                    >
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                      {fontError}
                    </p>
                  )}
                  {uploadedFonts.length > 0 && (
                    <ul className="mt-3 space-y-2">
                      {uploadedFonts.map((font) => (
                        <li
                          key={font.id}
                          className="flex items-center justify-between gap-3 rounded-md border border-neutral-200 px-3 py-2 dark:border-neutral-800"
                        >
                          <span
                            className="flex min-w-0 items-center gap-2 truncate text-sm"
                            style={{ fontFamily: font.cssFamily }}
                          >
                            {design.fontFamily === font.id && (
                              <Check
                                aria-label="Selected"
                                className="h-4 w-4 shrink-0 text-emerald-600"
                              />
                            )}
                            <span className="truncate">
                              Local · {font.name}
                            </span>
                          </span>
                          <button
                            type="button"
                            onClick={() => removeUploadedFont(font)}
                            aria-label={`Remove ${font.name}`}
                            className="rounded-md p-1.5 text-neutral-500 hover:bg-neutral-100 hover:text-red-600 dark:hover:bg-neutral-800"
                          >
                            <X className="h-4 w-4" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                </div>
              </AccordionSection>
            </div>
          </div>
          <CareerLibraryPanel
            resume={resume}
            setResume={setResume}
            draftId={activeDraft.id}
            careerLibrary={careerLibrary}
            onWorkspaceImport={prepareLocalWorkspaceRestore}
            selectedJob={tailoringDraftId === activeDraft.id ? selectedJob ?? undefined : undefined}
          />
        </section>

        <div className="min-w-0">
          <ResumeDocument
            resume={resume}
            sections={sections}
            design={design}
            fontFamily={selectedFont.cssFamily}
          />
          <div className="resume-ats-preview">
            <AtsSafePreview resume={resume} sections={sections} />
          </div>
        </div>
        {store.snapshots.length > 0 && (
          <section className="mt-8 rounded-xl border border-neutral-200 bg-white p-5 dark:border-neutral-800 dark:bg-neutral-900">
            <h2 className="text-lg font-semibold">Submitted Snapshots</h2>
            <p className="mt-1 text-sm text-neutral-500">
              Immutable records of submitted content and the canonical evidence revisions used.
            </p>
            <label className="mt-4 block max-w-xl text-sm font-medium">
              Submitted Snapshot
              <select
                aria-label="Submitted Snapshot"
                value={selectedSnapshotId}
                onChange={(event) => setSelectedSnapshotId(event.target.value)}
                className={INPUT_CLASS}
              >
                <option value="">Choose a submitted snapshot</option>
                {store.snapshots.map((snapshot) => (
                  <option key={snapshot.id} value={snapshot.id}>
                    {snapshot.targetApplicationId} · {snapshot.draftName} ·{" "}
                    {new Date(snapshot.submittedAt).toLocaleString()}
                  </option>
                ))}
              </select>
            </label>
            {store.snapshots
              .filter((snapshot) => snapshot.id === selectedSnapshotId)
              .map((snapshot) => (
                <div key={snapshot.id} className="mt-4 space-y-4">
                  <div
                    aria-label="Export Submitted Snapshot"
                    className="flex flex-wrap items-center gap-2"
                  >
                    <span className="text-sm font-medium">
                      Export Submitted Snapshot:
                    </span>
                    {(["pdf", "markdown", "text", "json"] as const).map(
                      (format) => (
                        <button
                          key={format}
                          type="button"
                          onClick={() => exportSnapshot(snapshot, format)}
                          className="rounded-md border border-neutral-300 px-3 py-2 text-sm dark:border-neutral-700"
                        >
                          {format === "pdf"
                            ? "PDF"
                            : format === "markdown"
                              ? "Markdown"
                              : format === "text"
                                ? "Plain Text"
                                : "JSON"}
                        </button>
                      ),
                    )}
                  </div>
                  <div>
                    <h3 className="mb-2 font-medium">Submitted Snapshot preview</h3>
                    <ResumeDocument
                      resume={{
                        ...snapshot.content,
                        experience: snapshot.content.experience.map((entry) => ({
                          ...entry,
                          accomplishments: [...entry.accomplishments],
                        })),
                        education: snapshot.content.education.map((entry) => ({
                          ...entry,
                        })),
                        projects: snapshot.content.projects.map((entry) => ({
                          ...entry,
                          accomplishments: [...entry.accomplishments],
                        })),
                        certifications: snapshot.content.certifications.map(
                          (entry) => ({ ...entry }),
                        ),
                        careerLibraryReferences:
                          snapshot.content.careerLibraryReferences.map(
                            (reference) => ({
                              ...reference,
                              evidenceIds: reference.evidenceIds
                                ? [...reference.evidenceIds]
                                : undefined,
                              artifactIds: reference.artifactIds
                                ? [...reference.artifactIds]
                                : undefined,
                            }),
                          ),
                      }}
                      sections={snapshot.sections.map((section) => ({ ...section }))}
                      design={{ ...snapshot.design }}
                      fontFamily={
                        RESUME_FONTS.find(
                          (font) => font.id === snapshot.design.fontFamily,
                        )?.cssFamily ?? RESUME_FONTS[0]!.cssFamily
                      }
                    />
                  </div>
                  <div className="rounded-md bg-neutral-50 p-3 text-sm dark:bg-neutral-800">
                    <p>
                      <strong>Submitted Snapshot:</strong> {snapshot.content.name || snapshot.draftName}
                    </p>
                    <p>
                      <strong>Application:</strong> {snapshot.targetApplicationId}
                    </p>
                    <p>
                      <strong>Submitted:</strong>{" "}
                      {new Date(snapshot.submittedAt).toLocaleString()}
                    </p>
                    <p className="mt-2 whitespace-pre-wrap">{snapshot.content.summary}</p>
                  </div>
                  <div>
                    <h3 className="font-medium">Canonical evidence at submission vs current</h3>
                    {snapshot.sources.length === 0 ? (
                      <p className="mt-2 text-sm text-neutral-500">
                        This snapshot has no linked Career Library evidence.
                      </p>
                    ) : (
                      <ul className="mt-2 space-y-3">
                        {snapshot.sources.map((source) => {
                          const current = careerLibrary.items.find(
                            (item) => item.id === source.libraryItemId,
                          );
                          const currentRevision =
                            current?.canonicalRevisionId ?? current?.updatedAt ?? null;
                          const changed =
                            !current ||
                            currentRevision !== source.canonicalRevisionId;
                          return (
                            <li
                              key={source.libraryItemId}
                              className="rounded-md border border-neutral-200 p-3 text-sm dark:border-neutral-700"
                            >
                              <p className="font-medium">
                                {source.libraryItemId}
                                {changed && (
                                  <span className="ml-2 text-amber-700 dark:text-amber-300">
                                    Canonical evidence changed
                                  </span>
                                )}
                              </p>
                              <div className="mt-2 grid gap-3 sm:grid-cols-2">
                                <p className="whitespace-pre-wrap">
                                  <strong>At submission:</strong>
                                  {"\n"}{source.canonicalTextAtSubmission}
                                </p>
                                <p className="whitespace-pre-wrap">
                                  <strong>Current:</strong>
                                  {"\n"}{current?.canonicalText ?? "Career Library record no longer exists."}
                                </p>
                              </div>
                              <p className="mt-2 text-xs text-neutral-500">
                                Evidence IDs at submission: {source.evidenceIds.join(", ") || "none"}
                              </p>
                              <p className="text-xs text-neutral-500">
                                Artifact references at submission: {(source.artifactIds ?? [])
                                  .map((id) => {
                                    const artifact = careerLibrary.artifactReferences.find(
                                      (candidate) => candidate.id === id,
                                    );
                                    if (!artifact) return `Missing ${id}`;
                                    return `${artifact.label}${artifact.archivedAt ? " (currently archived)" : ""}`;
                                  })
                                  .join(", ") || "none"}
                              </p>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                </div>
              ))}
          </section>
        )}
      </div>
      <p className="resume-builder-footer mt-6 text-center text-xs text-neutral-500 dark:text-neutral-400">
        Working Drafts save in this browser. Export creates a separate file;
        Print opens the browser print dialog.
      </p>
      <ConfirmDialog
        open={isDeleteDialogOpen}
        title="Delete resume?"
        description={`“${activeDraft.name}” and its content will be permanently deleted from this browser. This action cannot be undone.`}
        confirmLabel="Delete resume"
        cancelLabel="Keep resume"
        destructive
        onConfirm={deleteActiveDraft}
        onCancel={() => setIsDeleteDialogOpen(false)}
      />
    </main>
  );
}

function downloadFile(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function cloneSnapshotContent(
  content: ResumeSnapshot["content"],
): ResumeContent {
  return {
    name: content.name,
    headline: content.headline,
    email: content.email,
    phone: content.phone,
    location: content.location,
    website: content.website,
    summary: content.summary,
    experience: content.experience.map((entry) => ({
      ...entry,
      accomplishments: [...entry.accomplishments],
    })),
    education: content.education.map((entry) => ({ ...entry })),
    projects: content.projects.map((entry) => ({
      ...entry,
      accomplishments: [...entry.accomplishments],
    })),
    skills: content.skills,
    certifications: content.certifications.map((entry) => ({ ...entry })),
    careerLibraryReferences: content.careerLibraryReferences.map(
      (reference) => ({
        ...reference,
        evidenceIds: reference.evidenceIds
          ? [...reference.evidenceIds]
          : undefined,
        artifactIds: reference.artifactIds
          ? [...reference.artifactIds]
          : undefined,
      }),
    ),
  };
}

function SectionControls({
  resume,
  sections,
  onChange,
}: {
  resume: ResumeContent;
  sections: ResumeSectionConfig[];
  onChange: (sections: ResumeSectionConfig[]) => void;
}) {
  return (
    <AccordionSection
      title={
        <span className="flex items-center justify-between gap-3">
          <span className="text-lg font-semibold">Page structure</span>
          <span className="text-sm font-normal text-neutral-500 dark:text-neutral-400">
            Order & visibility
          </span>
        </span>
      }
      description="Choose which sections appear and arrange their order."
    >
      <div className="space-y-2 pt-5">
        {sections.map((section, index) => {
          const hasContent = hasResumeSectionContent(resume, section.id);
          return (
            <div
              key={section.id}
              className="flex items-center gap-2 rounded-md border border-neutral-200 px-3 py-2 dark:border-neutral-800"
            >
              <span
                aria-hidden="true"
                className="w-5 shrink-0 text-xs text-neutral-400"
              >
                {index + 1}.
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium">
                  {RESUME_SECTION_LABELS[section.id]}
                </span>
                <span className="block text-xs text-neutral-500 dark:text-neutral-400">
                  {hasContent ? "Has content" : "Empty"}
                  {!section.visible ? " · Hidden" : ""}
                </span>
              </span>
              <button
                type="button"
                onClick={() =>
                  onChange(
                    moveResumeSection(
                      sections,
                      section.id,
                      -1,
                    ),
                  )
                }
                disabled={index === 0}
                aria-label={`Move ${RESUME_SECTION_LABELS[section.id]} up`}
                className="rounded p-1.5 text-neutral-500 hover:bg-neutral-100 disabled:opacity-30 dark:hover:bg-neutral-800"
              >
                ↑
              </button>
              <button
                type="button"
                onClick={() =>
                  onChange(moveResumeSection(sections, section.id, 1))
                }
                disabled={index === sections.length - 1}
                aria-label={`Move ${RESUME_SECTION_LABELS[section.id]} down`}
                className="rounded p-1.5 text-neutral-500 hover:bg-neutral-100 disabled:opacity-30 dark:hover:bg-neutral-800"
              >
                ↓
              </button>
              <button
                type="button"
                onClick={() =>
                  onChange(
                    setResumeSectionVisibility(
                      sections,
                      section.id,
                      !section.visible,
                    ),
                  )
                }
                aria-label={`${section.visible ? "Hide" : "Show"} ${RESUME_SECTION_LABELS[section.id]}`}
                className="rounded p-1.5 text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
              >
                {section.visible ? (
                  <Eye className="h-4 w-4" />
                ) : (
                  <EyeOff className="h-4 w-4" />
                )}
              </button>
            </div>
          );
        })}
        <button
          type="button"
          onClick={() => onChange(resetResumeSectionOrder(sections))}
          className="mt-2 inline-flex items-center gap-2 rounded-md border border-neutral-300 px-3 py-2 text-sm hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-800"
        >
          <RotateCcw className="h-4 w-4" />
          Restore default order
        </button>
      </div>
    </AccordionSection>
  );
}

function DesignSlider({
  label,
  value,
  min,
  max,
  step,
  displayValue,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  displayValue: string;
  onChange: (value: number) => void;
}) {
  return (
    <label className="block text-sm">
      <span className="flex items-center justify-between gap-2 font-medium">
        {label}
        <output className="text-xs font-normal text-neutral-500 dark:text-neutral-400">
          {displayValue}
        </output>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={label}
        onChange={(event) => onChange(Number(event.target.value))}
        className={SLIDER_CLASS}
      />
    </label>
  );
}
