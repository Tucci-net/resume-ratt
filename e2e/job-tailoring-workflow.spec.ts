import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { createInitialResumeDraftStore, RESUME_DRAFT_STORAGE_KEY } from "../lib/resume/persistence";

const careerLibraryStorageKey = "resume-ratt:career-library";
const jobId = "sample:1";
const evidenceId = "evidence-typescript";
const libraryItemId = "library-typescript";

test("tailors a selected job with reviewed Career Library evidence and records its snapshot", async ({ page }) => {
  test.skip(process.env.RESUME_RATT_E2E_PRODUCTION === "true", "Job discovery is development-only.");

  const resetJob = await page.request.patch("/api/job-discovery", {
    data: { id: jobId, status: "new" },
  });
  expect(resetJob.ok()).toBe(true);

  const draftStore = createInitialResumeDraftStore();
  draftStore.drafts[0]!.resume.name = "Synthetic Resume Owner";
  draftStore.drafts[0]!.resume.summary = "Original summary remains unchanged.";

  const timestamp = "2026-01-02T00:00:00.000Z";
  const careerLibrary = {
    version: 3,
    items: [{
      id: libraryItemId,
      type: "skill",
      canonicalText: "TypeScript",
      canonicalRevisionId: "revision-typescript",
      tags: [],
      skills: ["TypeScript"],
      metrics: [],
      evidenceIds: [evidenceId],
      verificationStatus: "verified",
      createdAt: timestamp,
      updatedAt: timestamp,
    }],
    evidenceRecords: [{
      schemaVersion: 1,
      id: evidenceId,
      sourceType: "document",
      label: "Synthetic engineering portfolio",
      reference: "portfolio-evidence",
      verificationStatus: "verified",
      createdAt: timestamp,
      updatedAt: timestamp,
    }],
    artifactReferences: [],
  };

  await page.goto("/");
  await page.evaluate(({ draftKey, draftValue, libraryKey, libraryValue }) => {
    localStorage.setItem(draftKey, JSON.stringify(draftValue));
    localStorage.setItem(libraryKey, JSON.stringify(libraryValue));
  }, {
    draftKey: RESUME_DRAFT_STORAGE_KEY,
    draftValue: draftStore,
    libraryKey: careerLibraryStorageKey,
    libraryValue: careerLibrary,
  });

  await page.goto("/job-discovery");
  await expect(page.getByRole("heading", { name: "Product Reliability Engineer" })).toBeVisible();
  await page.getByRole("link", { name: "Tailor this job" }).click();

  const selectedJob = page.getByRole("region", { name: "Selected job" });
  await expect(selectedJob).toContainText("Example · Product Reliability Engineer");
  await expect(selectedJob).toContainText("Source: sample (greenhouse)");
  await expect(selectedJob).toContainText("Build reliable services with TypeScript and improve platform observability.");

  const sourceDraftBefore = await page.evaluate((key) => {
    const store = JSON.parse(localStorage.getItem(key) ?? "{}") as {
      activeDraftId: string;
      drafts: Array<{ id: string; resume: unknown }>;
    };
    return {
      id: store.activeDraftId,
      resume: store.drafts.find((draft) => draft.id === store.activeDraftId)?.resume,
    };
  }, RESUME_DRAFT_STORAGE_KEY);
  const libraryBefore = await page.evaluate((key) => localStorage.getItem(key), careerLibraryStorageKey);

  await page.getByRole("button", { name: "Create job-specific draft" }).click();
  const jobSpecificUrl = new URL(page.url());
  const draftId = jobSpecificUrl.searchParams.get("draftId");
  expect(jobSpecificUrl.searchParams.get("jobId")).toBe(jobId);
  expect(draftId).toBeTruthy();
  await expect(page.getByLabel("Resume draft")).toHaveValue(draftId!);

  await page.getByRole("button", { name: /^Career Library/ }).first().click();
  const careerLibraryPanel = page.getByRole("region", { name: /Career Library/ });
  await expect(careerLibraryPanel).toContainText("Suggested overlap for Product Reliability Engineer");
  await expect(careerLibraryPanel).toContainText("skill: “TypeScript” appears in the job description");
  await expect(careerLibraryPanel).toContainText("Career Library claim status: verified");
  await expect(careerLibraryPanel).toContainText("Synthetic engineering portfolio: verified");
  await expect(careerLibraryPanel).toContainText("suggestions only, not a qualification verdict");

  await careerLibraryPanel.getByRole("button", { name: "Add to resume", exact: true }).click();
  await page.getByRole("textbox", { name: "Summary", exact: true }).fill("Tailored summary reviewed by the user.");
  await expect(page.locator(".resume-print-area")).toContainText("TypeScript");
  await expect(page.locator(".resume-print-area")).toContainText("Tailored summary reviewed by the user.");

  const afterTailoring = await page.evaluate(({ draftKey, libraryKey, sourceId }) => {
    const store = JSON.parse(localStorage.getItem(draftKey) ?? "{}") as {
      activeDraftId: string;
      drafts: Array<{ id: string; resume: { skills: string; summary: string; careerLibraryReferences: Array<{ libraryItemId: string; evidenceIds?: string[] }> } }>;
    };
    const library = localStorage.getItem(libraryKey);
    return {
      activeDraftId: store.activeDraftId,
      sourceResume: store.drafts.find((draft) => draft.id === sourceId)?.resume,
      tailoredDraft: store.drafts.find((draft) => draft.id === store.activeDraftId)?.resume,
      library,
    };
  }, {
    draftKey: RESUME_DRAFT_STORAGE_KEY,
    libraryKey: careerLibraryStorageKey,
    sourceId: sourceDraftBefore.id,
  });
  expect(afterTailoring.activeDraftId).toBe(draftId);
  expect(afterTailoring.sourceResume).toEqual(sourceDraftBefore.resume);
  expect(afterTailoring.library).toBe(libraryBefore);
  expect(afterTailoring.tailoredDraft?.skills).toContain("TypeScript");
  expect(afterTailoring.tailoredDraft?.careerLibraryReferences).toContainEqual(
    expect.objectContaining({ libraryItemId, evidenceIds: [evidenceId] }),
  );

  await page.reload();
  await expect(page.getByRole("region", { name: "Selected job" })).toContainText(jobId);
  await expect(page.getByLabel("Resume draft")).toHaveValue(draftId!);
  await expect(page.locator(".resume-print-area")).toContainText("TypeScript");
  await expect(page.getByRole("textbox", { name: "Summary", exact: true })).toHaveValue("Tailored summary reviewed by the user.");

  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Plain Text", exact: true }).click();
  const download = await downloadPromise;
  const exportPath = await download.path();
  expect(exportPath).toBeTruthy();
  const exportedText = await readFile(exportPath!, "utf8");
  expect(exportedText).toContain("TypeScript");
  expect(exportedText).toContain("Tailored summary reviewed by the user.");

  await expect(page.getByText(`Snapshot target job ID: ${jobId}`)).toBeVisible();
  await page.getByRole("button", { name: "Create Submitted Snapshot" }).click();
  const savedSnapshot = await page.waitForFunction(({ key, targetId, evidence, itemId }) => {
    const store = JSON.parse(localStorage.getItem(key) ?? "{}") as {
      snapshots?: Array<{
        id: string;
        targetApplicationId: string;
        content: { skills: string; summary: string };
        sources: Array<{ libraryItemId: string; evidenceIds: string[]; provenanceStatus?: string }>;
      }>;
    };
    return store.snapshots?.find((snapshot) => snapshot.targetApplicationId === targetId &&
      snapshot.content.skills.includes("TypeScript") &&
      snapshot.content.summary.includes("Tailored summary reviewed by the user.") &&
      snapshot.sources.some((source) => source.libraryItemId === itemId &&
        source.evidenceIds.includes(evidence) && source.provenanceStatus === "exact"));
  }, { key: RESUME_DRAFT_STORAGE_KEY, targetId: jobId, evidence: evidenceId, itemId: libraryItemId });
  const snapshot = await savedSnapshot.jsonValue() as { id: string };

  await page.goto("/job-discovery");
  await expect(page.getByRole("heading", { name: "Product Reliability Engineer" })).toBeVisible();
  await page.getByText("Record application attempt").click();
  const snapshotSelect = page.getByLabel("Résumé snapshot (optional)");
  await expect(snapshotSelect).toHaveValue(snapshot.id);
  await page.getByLabel("Application event").selectOption("SUBMITTED");
  await page.getByLabel("I confirm I actually submitted this application to the employer.").check();
  await page.getByRole("button", { name: "Record attempt" }).click();
  await expect(page.getByText("Application history: EXACT", { exact: false })).toBeVisible();

  const applicationResponse = await page.request.get("/api/applications");
  expect(applicationResponse.ok()).toBe(true);
  const applicationStore = await applicationResponse.json() as {
    applications: Array<{
      opening: { jobId: string };
      resumeSnapshot?: { id: string };
    }>;
  };
  expect(applicationStore.applications).toContainEqual(
    expect.objectContaining({
      opening: expect.objectContaining({ jobId }),
      resumeSnapshot: expect.objectContaining({ id: snapshot.id }),
    }),
  );

  const finalLibrary = await page.evaluate((key) => localStorage.getItem(key), careerLibraryStorageKey);
  const finalDraftStore = await page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "{}"), RESUME_DRAFT_STORAGE_KEY) as {
    drafts: Array<{ id: string; resume: unknown }>;
  };
  expect(finalLibrary).toBe(libraryBefore);
  expect(finalDraftStore.drafts.find((draft) => draft.id === sourceDraftBefore.id)?.resume).toEqual(sourceDraftBefore.resume);
});
