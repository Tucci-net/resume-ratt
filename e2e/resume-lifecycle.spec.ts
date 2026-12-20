import { readFile } from "node:fs/promises";
import { inflateSync } from "node:zlib";
import { expect, test } from "@playwright/test";

test("reviews plain-text résumé import before saving it to Career Library", async ({
  page,
}) => {
  const library = await openCareerLibrary(page);
  await library.getByRole("button", { name: "Import Resume" }).click();
  await library.getByLabel("Résumé text to import").fill(`Summary
Synthetic product engineer focused on reliable systems.

Experience
Staff Engineer — Example Labs
Improved API reliability by 30%.

Education
BS Computer Science — State University

Projects
Open-source observability tool

Skills
TypeScript, Playwright

Certifications
Cloud Reliability Certificate`);
  await library.getByRole("button", { name: "Review pasted text" }).click();
  await expect(library.getByRole("heading", { name: "Review Import" })).toBeVisible();
  await expect(library.getByRole("article")).toHaveCount(6);

  const beforeApproval = await page.evaluate(() => ({
    libraryItems: JSON.parse(
      localStorage.getItem("resume-ratt:career-library") ?? '{"items":[]}',
    ).items.length,
    draftSummary: JSON.parse(
      localStorage.getItem("resume-ratt:drafts") ?? '{"drafts":[{"resume":{}}]}',
    ).drafts[0]?.resume.summary ?? "",
  }));
  expect(beforeApproval).toEqual({ libraryItems: 0, draftSummary: "" });

  await library
    .getByRole("button", { name: "Approve and save selected items" })
    .click();
  await expect(
    library.getByRole("status").filter({ hasText: "Added 6 reviewed items" }),
  ).toBeVisible();
  await expect(page.locator(".resume-paper-page")).toContainText(
    "Synthetic product engineer focused on reliable systems.",
  );
  await page.waitForFunction(() => {
    const rawLibrary = localStorage.getItem("resume-ratt:career-library");
    const rawDrafts = localStorage.getItem("resume-ratt:drafts");
    if (!rawLibrary || !rawDrafts) return false;
    const items = JSON.parse(rawLibrary).items as unknown[];
    const drafts = JSON.parse(rawDrafts).drafts as Array<{
      resume: { summary: string };
    }>;
    return (
      items.length === 6 &&
      drafts[0]?.resume.summary.includes(
        "Synthetic product engineer focused on reliable systems.",
      )
    );
  });

  await page.reload();
  await expect(page.locator(".resume-paper-page")).toContainText(
    "Synthetic product engineer focused on reliable systems.",
  );
  await page.getByRole("button", { name: /Career Library/ }).click();
  const summaryItem = page
    .getByRole("region", { name: /Career Library/ })
    .locator("article")
    .filter({ hasText: "summary · unverified" });
  await expect(summaryItem.getByLabel("Canonical text")).toHaveValue(
    "Synthetic product engineer focused on reliable systems.",
  );
});

test("links Evidence Records to a Working Draft, confirms edited wording, and snapshots provenance", async ({
  page,
}) => {
  const library = await openCareerLibrary(page);
  await addLibraryItem(library, "summary", "Reliable systems engineer");
  const itemCard = library
    .locator("article")
    .filter({ hasText: "summary · unverified" })
    .first();
  const itemId = await page.evaluate(() => {
    const raw = localStorage.getItem("resume-ratt:career-library");
    if (!raw) return "";
    return JSON.parse(raw).items[0]?.id ?? "";
  });
  expect(itemId).toBeTruthy();

  await library
    .getByLabel("Career Library claim for evidence")
    .selectOption(itemId);
  await library.getByLabel("Evidence source label").fill("Synthetic performance review");
  await library
    .getByLabel("Evidence source reference")
    .fill("review-2026.pdf");
  await library
    .getByLabel("Evidence excerpt")
    .fill("Maintained reliable services.");
  await library.getByRole("button", { name: "Create and link Evidence Record" }).click();
  await expect(itemCard).toContainText("Synthetic performance review");
  await itemCard
    .getByLabel("Evidence status for Synthetic performance review")
    .selectOption("verified");

  const claimLinks = library.getByRole("group", {
    name: "Related Career Library claims",
  });
  await claimLinks.getByLabel("Reliable systems engineer").check();
  const evidenceLinks = library.getByRole("group", {
    name: "Related Evidence Records",
  });
  await evidenceLinks.getByLabel("Synthetic performance review").check();
  await library.getByLabel("Artifact label", { exact: true }).fill("Review document");
  await library
    .getByLabel("Artifact URI", { exact: true })
    .fill("file:///local/review-2026.pdf");
  await library
    .getByLabel("Artifact detail", { exact: true })
    .fill("Supporting annual performance review.");
  await library.getByRole("button", { name: "Add Artifact Reference" }).click();
  await expect(library).toContainText("Local-only reference · not portable to another device.");

  await itemCard
    .getByLabel("Resume-specific wording")
    .fill("Maintained reliable services for production customers.");
  await itemCard.getByRole("button", { name: "Add to resume" }).click();
  await library
    .getByRole("button", {
      name: "Propose as a new Career Library wording variant",
    })
    .click();
  await expect(itemCard).toContainText("Synthetic performance review");
  await itemCard.getByRole("button", { name: "Approve variant" }).click();
  await expect(itemCard).toContainText("approved by local-user at");
  const confirmWording = library.getByRole("button", {
    name: "I confirm this draft wording is accurate",
  });
  await expect(confirmWording).toBeVisible();
  await confirmWording.click();
  await expect(library).toContainText("user-confirmed");

  await page.getByLabel("Target job or application ID").fill("evidence-workflow-test");
  await page.getByRole("button", { name: "Create Submitted Snapshot" }).click();
  await page.waitForFunction((expectedItemId) => {
    const raw = localStorage.getItem("resume-ratt:drafts");
    if (!raw) return false;
    const store = JSON.parse(raw) as {
      snapshots: Array<{
        targetApplicationId: string;
        sources: Array<{
          libraryItemId: string;
          evidenceIds: string[];
          artifactIds?: string[];
          provenanceStatus?: string;
        }>;
      }>;
    };
    const snapshot = store.snapshots.find(
      (entry) => entry.targetApplicationId === "evidence-workflow-test",
    );
    return snapshot?.sources.some(
      (source) =>
        source.libraryItemId === expectedItemId &&
        source.evidenceIds.length === 1 &&
        source.artifactIds?.length === 1 &&
        source.provenanceStatus === "user-confirmed",
    );
  }, itemId);

  await page.getByRole("button", { name: /^Career Library/ }).first().click();
  await page.getByRole("button", { name: "New draft" }).click();
  await page.getByRole("button", { name: /^Career Library/ }).first().click();
  const reusableItemCard = library
    .locator("article")
    .filter({ hasText: "summary · unverified" })
    .first();
  await reusableItemCard
    .getByRole("button", { name: "Use approved wording" })
    .click();
  await reusableItemCard.getByRole("button", { name: "Add to resume" }).click();
  await expect(library).toContainText("Provenance: derived");

  await itemCard
    .getByRole("button", { name: "Archive Evidence Record" })
    .click();
  await expect(itemCard).toContainText(
    "no longer counts as current support",
  );
  await itemCard.getByRole("button", { name: "Archive variant" }).click();
  await expect(itemCard).toContainText("archived");
  await library
    .getByRole("button", { name: "Archive Artifact Reference" })
    .click();
  await expect(library).toContainText("Artifact Reference archived");
  const archivedEvidenceAndSnapshot = await page.evaluate((expectedItemId) => {
    const library = JSON.parse(
      localStorage.getItem("resume-ratt:career-library") ?? "{}",
    );
    const drafts = JSON.parse(
      localStorage.getItem("resume-ratt:drafts") ?? "{}",
    );
    const evidence = library.evidenceRecords?.[0];
    const artifact = library.artifactReferences?.[0];
    const snapshot = drafts.snapshots?.find(
      (entry: { targetApplicationId: string }) =>
        entry.targetApplicationId === "evidence-workflow-test",
    );
    return {
      evidenceArchived: Boolean(evidence?.archivedAt),
      artifactArchived: Boolean(artifact?.archivedAt),
      snapshotSource: snapshot?.sources?.find(
        (source: { libraryItemId: string }) =>
          source.libraryItemId === expectedItemId,
      ),
    };
  }, itemId);
  expect(archivedEvidenceAndSnapshot.evidenceArchived).toBe(true);
  expect(archivedEvidenceAndSnapshot.artifactArchived).toBe(true);
  expect(archivedEvidenceAndSnapshot.snapshotSource).toMatchObject({
    libraryItemId: itemId,
    provenanceStatus: "user-confirmed",
  });
  expect(archivedEvidenceAndSnapshot.snapshotSource.evidenceIds).toHaveLength(1);
  expect(archivedEvidenceAndSnapshot.snapshotSource.artifactIds).toHaveLength(1);
  expect(archivedEvidenceAndSnapshot.snapshotSource.variantId).toBeTruthy();
  await expect(itemCard).toContainText(
    "Supporting evidence is missing or archived and this variant cannot be presented as currently verified.",
  );
  await page.reload();
  await expect(page.getByRole("textbox", { name: "Summary" })).toHaveValue(
    "Maintained reliable services for production customers.",
  );
  await page.getByRole("button", { name: /Career Library/ }).click();
  const reloadedCard = page
    .getByRole("region", { name: /Career Library/ })
    .locator("article")
    .filter({ hasText: "summary · unverified" })
    .first();
  await expect(reloadedCard).toContainText("Synthetic performance review");
  await expect(reloadedCard).toContainText("verified");
  await expect(reloadedCard).toContainText("archived");
  await expect(page.getByRole("region", { name: /Career Library/ })).toContainText(
    "Local-only reference · not portable to another device.",
  );
});

test("round-trips a Markdown résumé through review and Career Library export/import", async ({
  page,
}) => {
  const library = await openCareerLibrary(page);
  await library.getByRole("button", { name: "Import Resume" }).click();
  await library.getByLabel("Choose Markdown / JSON").setInputFiles({
    name: "synthetic-resume.md",
    mimeType: "text/markdown",
    buffer: Buffer.from(
      "# Alex Candidate\nHeadline: Systems Engineer\nEmail: alex@example.test\nWebsite: [Website](https://example.test/profile)\n\n## Summary\n\nMarkdown round-trip evidence",
    ),
  });
  await expect(library.getByRole("heading", { name: "Review Import" })).toBeVisible();
  const importReview = library.getByRole("region", {
    name: "Import Resume",
  });
  await expect(importReview.getByRole("article")).toHaveCount(2);
  await expect(
    importReview.getByLabel("Edit Contact import item"),
  ).toHaveValue(/Name: Alex Candidate/);
  await library
    .getByRole("button", { name: "Approve and save selected items" })
    .click();
  await expect(page.getByLabel("Full name")).toHaveValue("Alex Candidate");
  await expect(page.getByLabel("Email")).toHaveValue("alex@example.test");
  await expect(page.getByLabel("Website or LinkedIn")).toHaveValue(
    "https://example.test/profile",
  );

  const itemCard = library
    .locator("article")
    .filter({ hasText: "summary · unverified" });
  const stableId = (await itemCard.locator("p").first().innerText())
    .split("ID ")[1]
    ?.toLowerCase();
  expect(stableId).toBeTruthy();

  const downloadPromise = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Markdown", exact: true })
    .click();
  const download = await downloadPromise;
  const exported = await readFile((await download.path())!, "utf8");
  expect(exported).toContain("Markdown round-trip evidence");

  await page.reload();
  await page.getByRole("button", { name: "New draft" }).click();
  await page.getByRole("button", { name: /Career Library/ }).click();
  await library.getByRole("button", { name: "Import Resume" }).click();
  await library.getByLabel("Choose Markdown / JSON").setInputFiles({
    name: "career-library-round-trip.md",
    mimeType: "text/markdown",
    buffer: Buffer.from(exported),
  });

  const roundTripReview = library.getByRole("region", {
    name: "Import Resume",
  });
  await expect(roundTripReview.getByRole("heading", { name: "Review Import" })).toBeVisible();
  await expect(roundTripReview.getByLabel("Résumé text to import")).toHaveValue(exported);
  await expect(roundTripReview.getByRole("article")).toHaveCount(2);
  await expect(roundTripReview.getByLabel("Edit Summary import item")).toHaveValue(
    "Markdown round-trip evidence",
  );
  await library
    .getByRole("button", { name: "Approve and save selected items" })
    .click();
  await expect(page.locator(".resume-paper-page")).toContainText(
    "Markdown round-trip evidence",
  );
  await expect(page.locator(".resume-paper-page")).toContainText(
    "Alex Candidate",
  );
  await expect(page.locator(".resume-paper-page")).toContainText(
    "https://example.test/profile",
  );
  await expect(page.locator(".resume-paper-page")).not.toContainText(stableId!);
});

test("preserves project description and accomplishments through a Markdown round trip", async ({
  page,
}) => {
  await page.goto("/resume");
  await expect(page.getByText("Saved in this browser")).toBeVisible();
  await page.getByRole("button", { name: "Add project", exact: true }).click();
  await page.getByRole("button", { name: "Project 1" }).click();
  await page.getByLabel("Project name").fill("Reliability Dashboard");
  await page.getByLabel("Description", { exact: true }).fill("Tracks service health.");
  await page.getByRole("button", { name: "Add bullet" }).click();
  await page.getByPlaceholder("Describe an accomplishment").fill(
    "Reduced incident response time: 20%.",
  );
  await page.getByRole("button", { name: "Add project", exact: true }).click();
  await page.getByRole("button", { name: "Project 2" }).click();
  await page.getByLabel("Project name").last().fill("Monitoring Toolkit");
  await page.getByRole("button", { name: "Add bullet" }).last().click();
  await page.getByPlaceholder("Describe an accomplishment").last().fill("Built health checks.");
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Markdown", exact: true }).click();
  const exported = await readFile((await (await downloadPromise).path())!, "utf8");
  expect(exported).toContain("Description: Tracks service health.");
  expect(exported).toContain("- Reduced incident response time: 20%.");

  await page.getByRole("button", { name: "New draft" }).click();
  await page.getByRole("button", { name: /Career Library/ }).click();
  const library = page.getByRole("region", { name: /Career Library/ });
  await library.getByRole("button", { name: "Import Resume" }).click();
  await library.getByLabel("Choose Markdown / JSON").setInputFiles({
    name: "resume.md",
    mimeType: "text/markdown",
    buffer: Buffer.from(exported),
  });
  await library.getByRole("button", { name: "Approve and save selected items" }).click();
  await expect(page.locator(".resume-paper-page")).toContainText("Tracks service health.");
  await expect(page.locator(".resume-paper-page")).toContainText(
    "Reduced incident response time: 20%.",
  );
  await expect(page.locator(".resume-paper-page")).toContainText("Built health checks.");
  await page.reload();
  await expect(page.locator(".resume-paper-page")).toContainText(
    "Reduced incident response time: 20%.",
  );
  await page.getByRole("button", { name: "Monitoring Toolkit" }).click();
  await expect(page.getByPlaceholder("Describe an accomplishment").last()).toHaveValue("Built health checks.");
  await expect(page.getByLabel("Description", { exact: true }).last()).toHaveValue("");
});

test("retains a draft edit when navigating away immediately", async ({ page }) => {
  await page.goto("/resume");
  await expect(page.getByText("Saved in this browser")).toBeVisible();
  await page.getByLabel("Full name").fill("Quick Navigation Candidate");
  await page.goto("/dashboard");
  await page.goto("/resume");
  await expect(page.getByLabel("Full name")).toHaveValue("Quick Navigation Candidate");
});

test("reuses library evidence across independently editable drafts after reload", async ({ page }) => {
  const library = await openCareerLibrary(page);
  await addLibraryItem(library, "summary", "Canonical reliability evidence");
  await library.locator("article").filter({ hasText: "summary · unverified" })
    .getByRole("button", { name: "Add to resume" }).click();
  await page.getByRole("button", { name: "Duplicate", exact: true }).click();
  await page.getByRole("textbox", { name: "Summary" }).fill("Application-specific wording");
  await page.getByRole("button", { name: "Save", exact: true }).click();

  await page.getByLabel("Resume draft").selectOption({ label: "My Resume" });
  await expect(page.getByRole("textbox", { name: "Summary" })).toHaveValue("Canonical reliability evidence");
  await page.reload();
  await page.getByLabel("Resume draft").selectOption({ label: "My Resume copy" });
  await expect(page.getByRole("textbox", { name: "Summary" })).toHaveValue("Application-specific wording");
  await page.getByRole("button", { name: /Career Library/ }).click();
  await expect(page.getByRole("region", { name: /Career Library/ }).locator("article")
    .filter({ hasText: "summary · unverified" }).getByLabel("Canonical text"))
    .toHaveValue("Canonical reliability evidence");
});

test("saves a revisioned draft and exports only visible presentation fields", async ({
  page,
}) => {
  await page.goto("/resume");
  await expect(page.getByText("Saved in this browser")).toBeVisible();
  await page.getByLabel("Full name").fill("Export Candidate");
  await page.getByRole("textbox", { name: "Summary" }).fill(
    "Visible summary for export.",
  );
  await page.getByRole("button", { name: /Page structure/ }).click();
  await page.getByRole("button", { name: "Hide Skills" }).click();

  await expect(page.getByText(/Working Draft revision/)).toBeVisible();
  await expect(page.getByText("Saved in this browser")).toBeVisible();
  const beforeSaveRevision = await page.evaluate(() => {
    const raw = localStorage.getItem("resume-ratt:drafts");
    if (!raw) return 0;
    return JSON.parse(raw).drafts[0]?.revision ?? 0;
  });
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText(/Working Draft revision/)).toBeVisible();
  await page.waitForFunction(
    (expectedVersion) => {
      const raw = localStorage.getItem("resume-ratt:drafts");
      if (!raw) return false;
      const store = JSON.parse(raw) as {
        version: number;
        drafts: Array<{ revision: number }>;
      };
      return store.version === expectedVersion && (store.drafts[0]?.revision ?? 0) > 1;
    },
    4,
  );

  const markdownDownload = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Markdown", exact: true })
    .click();
  const markdownFile = await markdownDownload;
  const markdown = await readFile((await markdownFile.path())!, "utf8");
  expect(markdown).toContain("# Export Candidate");
  expect(markdown).toContain("## Summary");
  expect(markdown).not.toContain("## Skills");
  expect(markdown).not.toContain("<br");
  expect(markdown).not.toContain("resume-ratt:career-library");

  const jsonDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "JSON", exact: true }).click();
  const jsonFile = await jsonDownload;
  const jsonText = await readFile((await jsonFile.path())!, "utf8");
  const exportedJson = JSON.parse(jsonText) as {
    content: { name: string; summary: string; skills: string };
    draft: { revision: number };
  };
  expect(exportedJson.content.name).toBe("Export Candidate");
  expect(exportedJson.content.summary).toBe("Visible summary for export.");
  expect(exportedJson.content.skills).toBe("");
  expect(exportedJson.draft.revision).toBeGreaterThanOrEqual(
    beforeSaveRevision,
  );

  const textDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "Plain Text" }).click();
  const textFile = await textDownload;
  const plainText = await readFile((await textFile.path())!, "utf8");
  expect(plainText).toContain("Export Candidate");
  expect(plainText).toContain("Visible summary for export.");
  expect(plainText).not.toContain("Skills");

  const pdfDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "PDF", exact: true }).click();
  const pdfFile = await pdfDownload;
  const pdfBuffer = await readFile((await pdfFile.path())!);
  expect(pdfBuffer.subarray(0, 4).toString()).toBe("%PDF");
  const pdfSource = pdfBuffer.toString("latin1");
  const pdfText = extractPdfText(pdfBuffer);
  expect(pdfSource).toMatch(/\/CreationDate\s+\d+\s+0 R/);
  expect(pdfSource).toContain("(D:20000101000000Z)");
  expect(pdfSource).toContain("/MediaBox [0 0 612 792]");
  expect(pdfSource).toContain("/Encoding /WinAnsiEncoding");
  expect(pdfText).toContain("Export Candidate TJ");
  expect(pdfText).toContain("Visible summary for export. TJ");
  expect(pdfText).toMatch(/\bTj\b|\bTJ\b/);
  expect(pdfText).not.toContain("Resume Ratt");
  expect(pdfText).not.toContain("http://127.0.0.1");
  expect(pdfText).not.toContain("Export Resume");
});

test("keeps draft edits separate and flags a working draft after canonical changes", async ({
  page,
}) => {
  const library = await openCareerLibrary(page);
  await addLibraryItem(library, "summary", "Canonical product reliability evidence");
  const itemCard = library
    .locator("article")
    .filter({ hasText: "summary · unverified" });
  await itemCard
    .getByLabel("Resume-specific wording")
    .fill("Presentation wording selected for this application");
  await itemCard.getByRole("button", { name: "Add to resume" }).click();
  await expect(page.locator(".resume-paper-page")).toContainText(
    "Presentation wording selected for this application",
  );

  const summaryField = page.getByRole("textbox", { name: "Summary" });
  await summaryField.fill("A draft-only summary edit");
  await expect(page.locator(".resume-paper-page")).toContainText(
    "A draft-only summary edit",
  );
  await expect(itemCard.getByLabel("Canonical text")).toHaveValue(
    "Canonical product reliability evidence",
  );

  await itemCard
    .getByLabel("Canonical text")
    .fill("Canonical evidence revised in the Career Library");
  await expect(
    page.getByRole("status").filter({
      hasText: "Canonical Career Evidence changed for 1 linked item",
    }),
  ).toBeVisible();
  await expect(summaryField).toHaveValue("A draft-only summary edit");
  await expect(page.locator(".resume-paper-page")).toContainText(
    "A draft-only summary edit",
  );
  await page.waitForFunction(() => {
    const raw = localStorage.getItem("resume-ratt:drafts");
    if (!raw) return false;
    const drafts = JSON.parse(raw).drafts as Array<{
      resume: { summary: string };
    }>;
    return drafts[0]?.resume.summary === "A draft-only summary edit";
  });

  await page.reload();
  await expect(page.getByRole("textbox", { name: "Summary" })).toHaveValue(
    "A draft-only summary edit",
  );
  await expect(
    page.getByRole("status").filter({
      hasText: "Canonical Career Evidence changed for 1 linked item",
    }),
  ).toBeVisible();
  await page.getByRole("button", { name: /Career Library/ }).click();
  const persistedCard = page
    .getByRole("region", { name: /Career Library/ })
    .locator("article")
    .filter({ hasText: "summary · unverified" });
  await expect(persistedCard.getByLabel("Canonical text")).toHaveValue(
    "Canonical evidence revised in the Career Library",
  );
});

test("freezes submitted content and compares its evidence with the current Career Library", async ({
  page,
}) => {
  const library = await openCareerLibrary(page);
  await addLibraryItem(library, "summary", "Evidence text at submission");
  const itemCard = library
    .locator("article")
    .filter({ hasText: "summary · unverified" });
  await itemCard.getByRole("button", { name: "Add to resume" }).click();
  await page.getByLabel("Full name").fill("Alex Synthetic");
  await page.getByLabel("Target job or application ID").fill("application-e2e-42");
  await page.getByRole("button", { name: "Create Submitted Snapshot" }).click();

  const submittedSection = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Submitted Snapshots" }) });
  await expect(submittedSection).toBeVisible();
  await expect(submittedSection).toContainText("application-e2e-42");
  await expect(
    submittedSection.locator(".resume-paper-page").first(),
  ).toContainText("Evidence text at submission");

  await itemCard
    .getByLabel("Canonical text")
    .fill("Evidence text after the submission");
  await expect(
    submittedSection.getByText("Canonical evidence changed", { exact: true }),
  ).toBeVisible();
  await page.getByRole("textbox", { name: "Summary" }).fill(
    "Working draft wording after submission",
  );
  await expect(
    submittedSection.locator(".resume-paper-page").first(),
  ).toContainText("Evidence text at submission");
  await expect(submittedSection).toContainText(
    "Evidence text after the submission",
  );
  const snapshotMarkdownDownload = page.waitForEvent("download");
  await submittedSection
    .getByRole("button", { name: "Markdown", exact: true })
    .click();
  const snapshotMarkdownFile = await snapshotMarkdownDownload;
  const snapshotMarkdown = await readFile(
    (await snapshotMarkdownFile.path())!,
    "utf8",
  );
  expect(snapshotMarkdown).toContain("Evidence text at submission");
  expect(snapshotMarkdown).not.toContain(
    "Working draft wording after submission",
  );
  expect(snapshotMarkdown).not.toContain(
    "Evidence text after the submission",
  );

  const snapshotId = await page.waitForFunction(() => {
    const raw = localStorage.getItem("resume-ratt:drafts");
    if (!raw) return null;
    const store = JSON.parse(raw) as {
      snapshots: Array<{
        id: string;
        targetApplicationId: string;
        content: { summary: string };
      }>;
    };
    const snapshot = store.snapshots.find(
      (entry) => entry.targetApplicationId === "application-e2e-42",
    );
    return snapshot?.content.summary === "Evidence text at submission"
      ? snapshot.id
      : null;
  });
  const id = await snapshotId.jsonValue();
  expect(typeof id).toBe("string");

  await page.reload();
  await expect(page.getByRole("textbox", { name: "Summary" })).toHaveValue(
    "Working draft wording after submission",
  );
  await page.getByLabel("Submitted Snapshot").selectOption(String(id));
  const reloadedSnapshot = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Submitted Snapshots" }) });
  await expect(
    reloadedSnapshot.locator(".resume-paper-page").first(),
  ).toContainText("Evidence text at submission");
  await expect(reloadedSnapshot).toContainText(
    "Evidence text after the submission",
  );
  const snapshotExports = reloadedSnapshot.locator('[aria-label="Export Submitted Snapshot"]');
  for (const format of ["Plain Text", "JSON", "PDF"] as const) {
    const downloadPromise = page.waitForEvent("download");
    await snapshotExports.getByRole("button", { name: format, exact: true }).click();
    const content = await readFile((await (await downloadPromise).path())!);
    const text = format === "PDF" ? extractPdfText(content) : content.toString("utf8");
    if (format === "PDF") expect(content.subarray(0, 4).toString()).toBe("%PDF");
    expect(text).toContain("Evidence text at submission");
    expect(text).not.toContain("Working draft wording after submission");
    expect(text).not.toContain("Evidence text after the submission");
  }
});

test("does not attribute hidden or cleared evidence to a submitted snapshot", async ({ page }) => {
  const library = await openCareerLibrary(page);
  await addLibraryItem(library, "skill", "Hidden synthetic skill");
  await library.locator("article").filter({ hasText: "skill · unverified" })
    .getByRole("button", { name: "Add to resume" }).click();
  await page.getByRole("button", { name: /Page structure/ }).click();
  await page.getByRole("button", { name: "Hide Skills" }).click();
  await page.getByLabel("Target job or application ID").fill("hidden-evidence-test");
  await page.getByRole("button", { name: "Create Submitted Snapshot" }).click();
  const submitted = page.locator("section").filter({
    has: page.getByRole("heading", { name: "Submitted Snapshots" }),
  });
  await expect(submitted).toContainText("This snapshot has no linked Career Library evidence.");
  await expect(submitted.locator(".resume-paper-page")).not.toContainText("Hidden synthetic skill");
  await page.reload();
  const snapshotId = await page.getByRole("option", { name: /hidden-evidence-test/ }).getAttribute("value");
  expect(snapshotId).toBeTruthy();
  await page.getByLabel("Submitted Snapshot").selectOption(snapshotId!);
  await expect(submitted).toContainText("This snapshot has no linked Career Library evidence.");
  await page.getByRole("button", { name: /Page structure/ }).click();
  await page.getByRole("button", { name: "Show Skills" }).click();
  await page.getByRole("textbox", { name: /^Skills/ }).fill("");
  await page.getByLabel("Target job or application ID").fill("cleared-evidence-test");
  await page.getByRole("button", { name: "Create Submitted Snapshot" }).click();
  await expect(submitted).toContainText("This snapshot has no linked Career Library evidence.");
});

test("records only retained summary and skill evidence after editing and reopening", async ({ page }) => {
  const library = await openCareerLibrary(page);
  for (const [type, text] of [
    ["summary", "First summary passage"],
    ["summary", "Second summary passage"],
    ["skill", "Python"],
    ["skill", "Linux"],
  ] as const) {
    await addLibraryItem(library, type, text);
    await library.locator("article").filter({ hasText: `${type} · unverified` })
      .last().getByRole("button", { name: "Add to resume" }).click();
  }
  await page.getByRole("textbox", { name: "Summary" }).fill("Second summary passage");
  await page.getByPlaceholder("Research, Figma, Prototyping").fill("Linux");
  await page.getByLabel("Target job or application ID").fill("edited-evidence-test");
  await page.getByRole("button", { name: "Create Submitted Snapshot" }).click();
  await page.reload();
  await expect(page.getByRole("textbox", { name: "Summary" })).toHaveValue("Second summary passage");
  await expect(page.getByPlaceholder("Research, Figma, Prototyping")).toHaveValue("Linux");

  const snapshot = await page.evaluate(() => {
    const raw = localStorage.getItem("resume-ratt:drafts");
    if (!raw) throw new Error("Missing draft store.");
    const store = JSON.parse(raw) as {
      snapshots: Array<{
        targetApplicationId: string;
        sources: Array<{ canonicalTextAtSubmission: string }>;
      }>;
    };
    return store.snapshots.find((item) => item.targetApplicationId === "edited-evidence-test");
  });
  expect(snapshot?.sources.map((source) => source.canonicalTextAtSubmission)).toEqual([
    "Second summary passage", "Linux",
  ]);
  const submitted = page.locator("section").filter({
    has: page.getByRole("heading", { name: "Submitted Snapshots" }),
  });
  const snapshotId = await page.getByRole("option", { name: /edited-evidence-test/ }).getAttribute("value");
  expect(snapshotId).toBeTruthy();
  await page.getByLabel("Submitted Snapshot").selectOption(snapshotId!);
  const download = page.waitForEvent("download");
  await submitted.getByRole("button", { name: "Markdown", exact: true }).click();
  const markdown = await readFile((await (await download).path())!, "utf8");
  expect(markdown).toContain("Second summary passage");
  expect(markdown).toContain("Linux");
  expect(markdown).not.toContain("First summary passage");
  expect(markdown).not.toContain("Python");

  await page.getByRole("button", { name: /Career Library/ }).click();
  await library.locator("article").filter({ hasText: "summary · unverified" })
    .first().getByRole("button", { name: "Add to resume" }).click();
  await expect(page.getByRole("textbox", { name: "Summary" })).toHaveValue(
    "Second summary passage\n\nFirst summary passage",
  );
  await library.locator("article").filter({ hasText: "skill · unverified" })
    .first().getByRole("button", { name: "Add to resume" }).click();
  await expect(page.getByPlaceholder("Research, Figma, Prototyping")).toHaveValue("Linux, Python");
  await page.reload();
  await expect(page.getByRole("textbox", { name: "Summary" })).toHaveValue(
    "Second summary passage\n\nFirst summary passage",
  );
  const reopened = await page.evaluate(() => {
    const raw = localStorage.getItem("resume-ratt:drafts");
    if (!raw) throw new Error("Missing draft store.");
    const store = JSON.parse(raw) as {
      activeDraftId: string;
      drafts: Array<{
        id: string;
        resume: { careerLibraryReferences: Array<{ canonicalTextAtLink: string; resumeText: string }> };
      }>;
      snapshots: Array<{
        targetApplicationId: string;
        sources: Array<{ canonicalTextAtSubmission: string }>;
      }>;
    };
    return {
      references: store.drafts.find((draft) => draft.id === store.activeDraftId)
        ?.resume.careerLibraryReferences,
      sources: store.snapshots.find((item) => item.targetApplicationId === "edited-evidence-test")
        ?.sources.map((source) => source.canonicalTextAtSubmission),
    };
  });
  expect(reopened.references).toHaveLength(4);
  expect(reopened.references?.map(({ canonicalTextAtLink, resumeText }) =>
    [canonicalTextAtLink, resumeText],
  )).toEqual([
    ["First summary passage", "First summary passage"],
    ["Second summary passage", "Second summary passage"],
    ["Python", "Python"],
    ["Linux", "Linux"],
  ]);
  expect(reopened.sources).toEqual(["Second summary passage", "Linux"]);
  await page.getByLabel("Submitted Snapshot").selectOption(snapshotId!);
  const savedAgain = page.waitForEvent("download");
  await submitted.getByRole("button", { name: "Markdown", exact: true }).click();
  const savedMarkdown = await readFile((await (await savedAgain).path())!, "utf8");
  expect(savedMarkdown).not.toContain("First summary passage");
  expect(savedMarkdown).not.toContain("Python");
});

test("rejects malformed Career Library Markdown and JSON without saving data", async ({
  page,
}) => {
  const library = await openCareerLibrary(page);
  await library.getByLabel("Import Career Data").setInputFiles({
    name: "malformed-library.md",
    mimeType: "text/markdown",
    buffer: Buffer.from("Not a Career Library Markdown document"),
  });
  await expect(library.locator('p[role="alert"]')).toContainText(
    "missing YAML front matter",
  );
  await library.getByLabel("Import Career Data").setInputFiles({
    name: "malformed-library.json",
    mimeType: "application/json",
    buffer: Buffer.from('{"version":'),
  });
  await expect(library.locator('p[role="alert"]')).toContainText(
    "not valid JSON",
  );
  expect(
    await page.evaluate(
      () =>
        JSON.parse(
          localStorage.getItem("resume-ratt:career-library") ??
            '{"items":[]}',
        ).items.length,
    ),
  ).toBe(0);
  await expect(library.locator("article")).toHaveCount(0);
});

test("rejects malformed résumé Markdown and JSON before review or saving", async ({
  page,
}) => {
  const library = await openCareerLibrary(page);
  await library.getByRole("button", { name: "Import Resume" }).click();
  const importSection = library.getByRole("region", { name: "Import Resume" });
  await importSection.getByLabel("Choose Markdown / JSON").setInputFiles({
    name: "malformed-resume.md",
    mimeType: "text/markdown",
    buffer: Buffer.from("---\nsummary: [unterminated\n---"),
  });
  await expect(importSection.locator('[role="alert"]')).toContainText(
    "No résumé sections were recognized",
  );
  await importSection.getByLabel("Choose Markdown / JSON").setInputFiles({
    name: "malformed-resume.json",
    mimeType: "application/json",
    buffer: Buffer.from('{"summary":'),
  });
  await expect(importSection.locator('[role="alert"]')).toContainText(
    "not valid JSON",
  );
  expect(
    await page.evaluate(
      () =>
        JSON.parse(
          localStorage.getItem("resume-ratt:career-library") ??
            '{"items":[]}',
        ).items.length,
    ),
  ).toBe(0);
  await expect(library.locator("article")).toHaveCount(0);
});

test("cancels résumé import without changing the draft or Career Library", async ({
  page,
}) => {
  const library = await openCareerLibrary(page);
  await library.getByRole("button", { name: "Import Resume" }).click();
  await library.getByLabel("Résumé text to import").fill(
    "Summary\nThis candidate must not be imported.",
  );
  await library.getByRole("button", { name: "Review pasted text" }).click();
  await expect(library.getByRole("heading", { name: "Review Import" })).toBeVisible();
  await library.getByRole("button", { name: "Close resume import" }).click();

  await expect(library.getByRole("heading", { name: "Review Import" })).toBeHidden();
  await expect(library.locator("article")).toHaveCount(0);
  await expect(page.locator(".resume-paper-page")).not.toContainText(
    "This candidate must not be imported.",
  );
  await page.reload();
  const savedCounts = await page.evaluate(() => ({
    library: JSON.parse(
      localStorage.getItem("resume-ratt:career-library") ?? '{"items":[]}',
    ).items.length,
    references: JSON.parse(
      localStorage.getItem("resume-ratt:drafts") ??
        '{"drafts":[{"resume":{"careerLibraryReferences":[]}}]}',
    ).drafts[0]?.resume.careerLibraryReferences.length,
  }));
  expect(savedCounts).toEqual({ library: 0, references: 0 });
});

test("excludes restricted résumé evidence from the default import selection", async ({
  page,
}) => {
  const library = await openCareerLibrary(page);
  await library.getByRole("button", { name: "Import Resume" }).click();
  await library.getByLabel("Choose Markdown / JSON").setInputFiles({
    name: "restricted-evidence.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify({
        experience: [
          {
            title: "Public platform engineer",
            company: "Example Systems",
          },
          {
            title: "Confidential acquisition work",
            company: "Example Systems",
            restricted: true,
          },
        ],
      }),
    ),
  });

  const review = library.getByRole("heading", { name: "Review Import" }).locator("..");
  const candidates = review.locator("..").locator("article");
  await expect(candidates).toHaveCount(2);
  await expect(candidates.nth(0).getByRole("checkbox")).toBeChecked();
  await expect(candidates.nth(1).getByRole("checkbox")).not.toBeChecked();
  await expect(candidates.nth(1)).toContainText(
    "Restricted evidence · excluded by default",
  );

  await library
    .getByRole("button", { name: "Approve and save selected items" })
    .click();
  await expect(page.locator(".resume-paper-page")).toContainText(
    "Public platform engineer",
  );
  await expect(page.locator(".resume-paper-page")).not.toContainText(
    "Confidential acquisition work",
  );
  await expect(
    library.getByRole("status").filter({ hasText: "Added 1 reviewed item" }),
  ).toBeVisible();
  await page.waitForFunction(() => {
    const raw = localStorage.getItem("resume-ratt:career-library");
    if (!raw) return false;
    const items = JSON.parse(raw).items as Array<{ restricted?: boolean }>;
    return items.length === 1 && !items[0]?.restricted;
  });
});

test("exports a read-only local workspace backup with career data and snapshots", async ({
  page,
}) => {
  const library = await openCareerLibrary(page);
  await addLibraryItem(library, "experience", "Synthetic backup claim");
  await page.getByLabel("Full name").fill("Morgan Lee");
  await page
    .getByLabel("Target job or application ID")
    .fill("backup-test-application");
  await page.getByRole("button", { name: "Create Submitted Snapshot" }).click();
  await page.waitForFunction(() => {
    const raw = localStorage.getItem("resume-ratt:drafts");
    return raw && JSON.parse(raw).snapshots.length === 1;
  });
  const before = await page.evaluate(() => ({
    careerLibrary: localStorage.getItem("resume-ratt:career-library"),
    drafts: localStorage.getItem("resume-ratt:drafts"),
  }));

  const downloadPromise = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Export Local Workspace Backup" })
    .click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe(
    "resume-ratt-local-workspace-v1.json",
  );
  const backup = JSON.parse(await readFile((await download.path())!, "utf8"));
  expect(backup.data.careerLibrary.items).toHaveLength(1);
  expect(backup.data.careerLibrary.items[0].canonicalText).toBe(
    "Synthetic backup claim",
  );
  expect(backup.data.resumeDrafts.snapshots).toHaveLength(1);
  expect(backup.data.resumeDrafts.drafts[0].resume.name).toBe("Morgan Lee");
  expect(backup.data.resumeDrafts.snapshots[0].targetApplicationId).toBe(
    "backup-test-application",
  );
  expect(
    await page.evaluate(() => ({
      careerLibrary: localStorage.getItem("resume-ratt:career-library"),
      drafts: localStorage.getItem("resume-ratt:drafts"),
    })),
  ).toEqual(before);

  const backupPath = (await download.path())!;
  await page.evaluate(() => {
    localStorage.removeItem("resume-ratt:career-library");
    localStorage.removeItem("resume-ratt:drafts");
  });
  await page.reload();
  await expect(page.getByText("Saved in this browser")).toBeVisible();
  const backupInput = page.getByLabel("Local workspace backup file");
  await expect(backupInput).toBeEnabled();
  await page.waitForFunction(() =>
    Boolean(
      localStorage.getItem("resume-ratt:career-library") &&
        localStorage.getItem("resume-ratt:drafts"),
    ),
  );
  const cleanBrowserState = await page.evaluate(() => ({
    careerLibrary: localStorage.getItem("resume-ratt:career-library"),
    drafts: localStorage.getItem("resume-ratt:drafts"),
  }));
  await backupInput.setInputFiles(backupPath);
  const preview = page.getByRole("region", { name: "Restore Preview" });
  await expect(preview).toContainText("1 Career Library items");
  await expect(preview).toContainText("1 Submitted Snapshots");
  await preview.getByRole("button", { name: "Cancel restore" }).click();
  await expect(preview).not.toBeVisible();
  expect(
    await page.evaluate(() => ({
      careerLibrary: localStorage.getItem("resume-ratt:career-library"),
      drafts: localStorage.getItem("resume-ratt:drafts"),
    })),
  ).toEqual(cleanBrowserState);

  await backupInput.setInputFiles(backupPath);
  const confirmedPreview = page.getByRole("region", { name: "Restore Preview" });
  await expect(confirmedPreview).toBeVisible();
  await confirmedPreview
    .getByRole("button", { name: "Apply merge-only restore" })
    .click();
  await expect(page.getByText("Saved in this browser")).toBeVisible();
  await page.waitForFunction(() => {
    const rawLibrary = localStorage.getItem("resume-ratt:career-library");
    const rawDrafts = localStorage.getItem("resume-ratt:drafts");
    return (
      Boolean(rawLibrary) &&
      JSON.parse(rawLibrary!).items[0]?.canonicalText ===
        "Synthetic backup claim" &&
      Boolean(rawDrafts) &&
      JSON.parse(rawDrafts!).drafts[0]?.resume.name === "Morgan Lee" &&
      JSON.parse(rawDrafts!).snapshots[0]?.targetApplicationId ===
        "backup-test-application"
    );
  });
});

test("routes native workspace import to a structured restore without flattening IDs", async ({ page }) => {
  const library = await openCareerLibrary(page);
  await library.getByRole("button", { name: "Import Resume" }).click();
  const raw = await readFile("tests/fixtures/native-workspace-v1.json", "utf8");
  const future = JSON.parse(raw);
  future.version = 2;
  await library.getByLabel("Résumé text to import").fill(JSON.stringify(future));
  await library.getByRole("button", { name: "Review pasted text" }).click();
  await expect(library.getByRole("alert")).toContainText('unsupported version "2"');
  await expect(page.getByRole("region", { name: "Restore Preview" })).toHaveCount(0);
  await library.getByLabel("Résumé text to import").fill(raw);
  await library.getByRole("button", { name: "Review pasted text" }).click();
  const preview = page.getByRole("region", { name: "Restore Preview" });
  await expect(preview).toContainText("1 Working Drafts");
  await preview.getByRole("button", { name: "Apply merge-only restore" }).click();
  await expect(page.getByLabel("Full name")).toHaveValue("Morgan Lee");
  await expect(page.getByRole("textbox", { name: "Skills Use commas or new lines between skills." })).toHaveValue("TypeScript, testing\nAutomation");
  await page.getByRole("button", { name: /Certification 1/ }).click();
  await expect(page.getByLabel("Certification name")).toHaveValue("");
  await expect(page.getByLabel("Issuing organization")).toHaveValue("");
  await expect(page.getByLabel("Issue date", { exact: true })).toHaveValue("");
  await expect(page.getByLabel("Credential ID (optional)")).toHaveValue("");
  const persisted = await page.evaluate(() => JSON.parse(localStorage.getItem("resume-ratt:drafts")!));
  expect(persisted.activeDraftId).toBe("draft-example");
  expect(persisted.drafts[0].resume.certifications[0].id).toBe("certification-internal-id");
  expect(persisted.drafts[0].resume.experience[0].accomplishments).toEqual(["First achievement", "Second achievement"]);
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export Local Workspace Backup" }).click();
  const download = await downloadPromise;
  const exported = JSON.parse(await readFile((await download.path())!, "utf8"));
  expect(exported.data).toEqual(JSON.parse(raw).data);
});

test("restore reports a draft ID collision as skipped and imports under a new ID only when approved", async ({ page }) => {
  await openCareerLibrary(page);
  await page.getByLabel("Full name").fill("Existing Local Draft");
  const input = page.getByLabel("Local workspace backup file");
  await expect(input).toBeEnabled();
  const archive = JSON.parse(await readFile("tests/fixtures/native-workspace-v1.json", "utf8"));
  archive.data.resumeDrafts.drafts[0].id = "default-resume";
  archive.data.resumeDrafts.activeDraftId = "default-resume";
  await input.setInputFiles({
    name: "archive.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(archive)),
  });
  const preview = page.getByRole("region", { name: "Restore Preview" });
  await expect(preview).toContainText("0 Working Drafts");
  await expect(preview).toContainText("imported draft was NOT restored");
  await preview.getByRole("checkbox", { name: /Import .*Example draft.* as a new draft/ }).check();
  await expect(preview).toContainText("1 Working Drafts");
  await expect(preview).toContainText("will be added as “default-resume-imported”");
  await preview.getByRole("button", { name: "Apply merge-only restore" }).click();
  await expect(page.getByLabel("Full name")).toHaveValue("Existing Local Draft");
  const persisted = await page.evaluate(() => JSON.parse(localStorage.getItem("resume-ratt:drafts")!));
  expect(persisted.activeDraftId).toBe("default-resume");
  expect(persisted.drafts.map((draft: { id: string }) => draft.id)).toEqual(["default-resume", "default-resume-imported"]);
  expect(persisted.drafts[0].resume.name).toBe("Existing Local Draft");
  expect(persisted.drafts[1].resume.experience[0]).toMatchObject({ id: "experience-id", employer: "Example", jobTitle: "Engineer" });
});

async function openCareerLibrary(
  page: import("@playwright/test").Page,
) {
  await page.goto("/resume");
  await expect(page.getByText("Saved in this browser")).toBeVisible();
  await page.getByRole("button", { name: /Career Library/ }).click();
  const library = page.getByRole("region", { name: /Career Library/ });
  await expect(
    library.getByRole("button", { name: "Import Resume" }),
  ).toBeVisible();
  return library;
}

async function addLibraryItem(
  library: import("@playwright/test").Locator,
  type: string,
  text: string,
) {
  await library.getByRole("combobox", { name: "Type" }).first().selectOption(type);
  await library
    .getByRole("textbox", { name: "Canonical text" })
    .first()
    .fill(text);
  await library.getByRole("button", { name: "Add to library" }).click();
  await expect(
    library.getByRole("status").filter({ hasText: "Added to the Career Library" }),
  ).toBeVisible();
}

function extractPdfText(pdfBuffer: Buffer): string {
  const pdfSource = pdfBuffer.toString("latin1");
  const textStreams: string[] = [];
  for (const match of pdfSource.matchAll(/stream\r?\n/g)) {
    const start = match.index + match[0].length;
    const end = pdfSource.indexOf("\nendstream", start);
    if (end < 0) continue;
    try {
      textStreams.push(
        inflateSync(pdfBuffer.subarray(start, end))
          .toString("latin1")
          .replace(/\[((?:.|\r?\n)*?)\]\s*TJ/g, (array) => {
            const encodedText = [...array.matchAll(/<([0-9a-f]+)>/gi)]
              .flatMap((segment) => {
                const hex = segment[1];
                return hex
                  ? [Buffer.from(hex, "hex").toString("latin1")]
                  : [];
              })
              .join("");
            return `${encodedText} TJ`;
          }),
      );
    } catch {
      continue;
    }
  }
  return textStreams.join("\n");
}
