import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { createInitialResumeDraftStore, RESUME_DRAFT_STORAGE_KEY } from "../lib/resume/persistence";

const postingUrl = "https://job-boards.greenhouse.io/synthetic-e2e/jobs/1001?utm_source=e2e";
const title = "Synthetic Imported Platform Engineer";
const retrievedDescription = "Operate TypeScript services & improve reliability.";

test("previews, reviews, saves, tailors, and records a Greenhouse URL import", async ({ page }) => {
  test.skip(process.env.RESUME_RATT_E2E_PRODUCTION === "true", "Job discovery is development-only.");
  await page.goto("/job-discovery");
  const jobCount = async () => ((await (await page.request.get("/api/job-discovery")).json()) as { jobs: unknown[] }).jobs.length;
  const initialCount = await jobCount();
  await page.getByText("Import a Greenhouse posting URL", { exact: true }).click();

  await page.getByLabel("Greenhouse posting URL").fill("https://example.com/jobs/1001");
  await page.getByRole("button", { name: "Retrieve posting" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Only Greenhouse-hosted" })).toContainText("Paste a job description");
  await page.getByLabel("Greenhouse posting URL").fill("https://boards.greenhouse.io/synthetic-e2e/jobs/1003");
  await page.getByRole("button", { name: "Retrieve posting" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "HTTP 503" })).toBeVisible();

  await page.getByLabel("Greenhouse posting URL").fill(postingUrl);
  await page.getByRole("button", { name: "Retrieve posting" }).click();
  const review = page.getByRole("region", { name: "Review imported job" });
  await expect(review).toContainText(`Submitted URL: ${postingUrl}`);
  await expect(review).toContainText("Retrieved from: https://boards-api.greenhouse.io/v1/boards/synthetic-e2e/jobs/1001?pay_transparency=true");
  await expect(review).toContainText("Reported posting URL: https://careers.synthetic-import.example/jobs?gh_jid=1001");
  await expect(review).toContainText("USD 100,000–130,000");
  await expect(review).toContainText("not used as compensation");
  await expect(review.getByLabel(/Job description/)).toHaveValue(retrievedDescription);
  expect(await jobCount()).toBe(initialCount);

  await review.getByLabel(/Job title/).fill("Edited before cancel");
  await expect(review.getByText("Job title (required; edited by you)")).toBeVisible();
  await review.getByRole("button", { name: "Cancel" }).click();
  await expect(review).toHaveCount(0);
  expect(await jobCount()).toBe(initialCount);

  await page.getByLabel("Greenhouse posting URL").fill(postingUrl);
  await page.getByRole("button", { name: "Retrieve posting" }).click();
  await review.getByLabel(/^Location/).fill("Portland, OR (hybrid)");
  await expect(review.getByText("Location (edited by you)")).toBeVisible();
  await review.getByRole("button", { name: "Save imported job" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Imported job saved" })).toBeVisible();
  const href = await page.getByRole("link", { name: "Tailor saved job" }).getAttribute("href");
  const id = new URL(href!, "http://localhost").searchParams.get("jobId")!;
  expect(id).toMatch(/^url:/);
  expect(await jobCount()).toBe(initialCount + 1);
  const stored = await (await page.request.get(`/api/job-discovery?jobId=${encodeURIComponent(id)}`)).json();
  expect(stored).toMatchObject({
    sourceKind: "url", title, companyName: "Synthetic Import Org", location: "Portland, OR (hybrid)", description: retrievedDescription,
    urlImport: {
      submittedUrl: postingUrl, boardToken: "synthetic-e2e", postingId: "1001",
      retrieved: { location: "Portland, OR", requisitionId: "SYN-1001" },
      fieldOrigins: { title: "retrieved", companyName: "retrieved", location: "edited", description: "retrieved" },
    },
  });
  for (const key of ["compensation", "providerId", "sourceUrl", "applyUrl", "requisitionId"]) expect(stored).not.toHaveProperty(key);

  await page.reload();
  const card = page.getByRole("region", { name: `Imported job ${id}` });
  await expect(card).toContainText("Source: Imported from Greenhouse URL");
  await expect(card).toContainText("Imported from URL; point-in-time snapshot, not refreshed");
  await expect(card.getByRole("link", { name: "Open reported posting" })).toHaveAttribute("href", "https://careers.synthetic-import.example/jobs?gh_jid=1001");

  await page.getByText("Import a Greenhouse posting URL", { exact: true }).click();
  await page.getByLabel("Greenhouse posting URL").fill("https://boards.greenhouse.io/synthetic-e2e/jobs/1001");
  await page.getByRole("button", { name: "Retrieve posting" }).click();
  await expect(page.getByText("This posting was already imported.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Open existing record" })).toHaveAttribute("href", `/resume?jobId=${encodeURIComponent(id)}`);
  await expect(page.getByRole("button", { name: "Save imported job" })).toHaveCount(0);
  expect(await jobCount()).toBe(initialCount + 1);

  await card.getByRole("link", { name: "Tailor this job" }).click();
  const selected = page.getByRole("region", { name: "Selected job" });
  await expect(selected).toContainText(`Synthetic Import Org · ${title}`);
  await expect(selected).toContainText("Imported from Greenhouse URL");
  await expect(selected).toContainText(id);
  await expect(selected).toContainText(retrievedDescription);

  await page.goto("/job-discovery");
  const applicationsBefore = await (await page.request.get("/api/applications")).json();
  const importedCard = page.getByRole("region", { name: `Imported job ${id}` });
  await importedCard.getByText("Record application attempt", { exact: true }).click();
  await importedCard.getByLabel("Application event").selectOption("STARTED");
  await importedCard.getByRole("button", { name: "Record attempt" }).click();
  await expect(importedCard.getByRole("alert")).toHaveCount(0);
  const applications = await (await page.request.get("/api/applications")).json();
  expect(applications.applications).toHaveLength(applicationsBefore.applications.length + 1);
  const attempt = applications.applications.find((item: { opening: { jobId: string } }) => item.opening.jobId === id);
  expect(attempt).toMatchObject({
    opening: { sourceKind: "url", jobId: id, description: retrievedDescription, urlImport: { postingId: "1001" } },
    events: [{ type: "STARTED" }],
  });
  expect(attempt.opening).not.toHaveProperty("sourceUrl");

  await page.getByRole("button", { name: "Applied", exact: true }).click();
  const recorded = page.getByRole("article").filter({ hasText: id });
  await expect(recorded).toHaveCount(1);
  await expect(recorded).toContainText("Source: Imported from Greenhouse URL");
  await expect(recorded).toContainText("Import provenance");
  await expect(recorded).toContainText("Status: STARTED");

  // Acceptance B and J: tailor and export the imported job, then record the confirmed submission on the same attempt.
  await page.evaluate(({ key, value }) => localStorage.setItem(key, JSON.stringify(value)), {
    key: RESUME_DRAFT_STORAGE_KEY,
    value: (() => {
      const store = createInitialResumeDraftStore();
      store.drafts[0]!.resume.name = "Synthetic Resume Owner";
      store.drafts[0]!.resume.summary = "Summary written by the user.";
      return store;
    })(),
  });
  await page.goto(`/resume?jobId=${encodeURIComponent(id)}`);
  await page.getByRole("button", { name: "Create job-specific draft" }).click();
  await expect(page.getByLabel("Resume draft")).toHaveValue(new URL(page.url()).searchParams.get("draftId")!);
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Plain Text", exact: true }).click();
  const exported = await readFile((await (await downloadPromise).path())!, "utf8");
  expect(exported).toContain("Synthetic Resume Owner");
  expect(exported).toContain("Summary written by the user.");
  expect(exported).not.toContain("Operate TypeScript services");
  expect(exported).not.toContain("<p>");

  await page.goto("/job-discovery");
  await page.getByRole("button", { name: "Applied", exact: true }).click();
  const attemptCard = page.getByRole("article").filter({ hasText: id });
  await attemptCard.getByText("Record application status", { exact: true }).click();
  await attemptCard.getByLabel("New event").selectOption("SUBMITTED");
  const saveEvent = attemptCard.getByRole("button", { name: "Save event" });
  await expect(saveEvent).toBeDisabled();
  await attemptCard.getByLabel("I confirm I actually submitted this application to the employer.").check();
  await saveEvent.click();
  await expect(attemptCard).toContainText("Status: SUBMITTED");
  await page.reload();
  await page.getByRole("button", { name: "Applied", exact: true }).click();
  await expect(page.getByRole("article").filter({ hasText: id })).toContainText("Status: SUBMITTED");
  const afterSubmit = await (await page.request.get("/api/applications")).json();
  const submittedAttempt = afterSubmit.applications.find((item: { opening: { jobId: string } }) => item.opening.jobId === id);
  expect(submittedAttempt.events.map((event: { type: string }) => event.type)).toEqual(["STARTED", "SUBMITTED"]);
  expect(submittedAttempt.events[1]).not.toHaveProperty("occurredAt");
});
