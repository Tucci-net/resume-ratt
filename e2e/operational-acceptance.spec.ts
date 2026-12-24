import { expect, test, type Page } from "@playwright/test";

// Acceptance C–I for the daily workflow: research handoff intake, deduplication, explicit
// submission confirmation, follow-ups, and the Today review. Uses only synthetic fixture data.

type Job = { id: string; title: string; status: string; sourceKind?: string; companyName?: string };
type Application = { id: string; opening: { jobId: string }; events: Array<{ type: string; occurredAt?: string }> };

async function jobs(page: Page) {
  return ((await (await page.request.get("/api/job-discovery")).json()) as { jobs: Array<{ job: Job }> }).jobs.map((item) => item.job);
}
async function applications(page: Page) {
  return ((await (await page.request.get("/api/applications")).json()) as { applications: Application[] }).applications;
}
async function research(page: Page, jobId: string) {
  return ((await (await page.request.get(`/api/research-handoff?jobId=${encodeURIComponent(jobId)}`)).json()) as { entries: unknown[] }).entries;
}

test("imports a multi-opportunity research handoff, deduplicates, and records a confirmed application", async ({ page }) => {
  test.skip(process.env.RESUME_RATT_E2E_PRODUCTION === "true", "Research handoff is development-only.");
  test.setTimeout(120_000);

  const suffix = Date.now().toString(36);
  const newTitle = `Synthetic Research Reliability Engineer ${suffix}`;
  const requiredQualification = `Synthetic qualification ${suffix}`;
  const handoff = "Here is the research you asked for.\n\n```json\n" + JSON.stringify({
    format: "resume-ratt.research-handoff",
    version: 1,
    generatedBy: "Synthetic research assistant",
    opportunities: [
      { title: "Product Reliability Engineer", employer: "Example", postingUrl: "https://example.com/job/", observations: ["Matches an existing job by URL."] },
      {
        title: newTitle, employer: "Synthetic Research Org", postingUrl: `https://example.org/careers/${suffix}?utm_source=assistant`,
        location: "Portland, OR", employmentType: "Full-time", compensation: null,
        requiredQualifications: [requiredQualification], concerns: ["Synthetic concern about on-call load."],
        nextAction: "Tailor résumé", followUpDate: "2020-01-02",
      },
      { title: "Product Reliability Engineer", employer: "Example" },
    ],
  }, null, 2) + "\n```\n";

  // H: seeded legacy jobs and existing applications remain readable.
  await page.goto("/job-discovery");
  await expect(page.getByRole("heading", { name: "Product Reliability Engineer" })).toBeVisible();
  if (!(await applications(page)).some((item) => item.opening.jobId === "sample:1")) {
    const started = await page.request.post("/api/applications", { data: { action: "create", jobId: "sample:1", type: "STARTED" } });
    expect(started.ok()).toBe(true);
  }
  const jobsBefore = await jobs(page);
  const applicationsBefore = await applications(page);
  const sampleBefore = jobsBefore.find((job) => job.id === "sample:1")!;
  const sampleResearchBefore = (await research(page, "sample:1")).length;

  const form = page.locator("details").filter({ has: page.getByText("Import research handoff", { exact: true }) });
  await form.getByText("Import research handoff", { exact: true }).click();

  // I: parsing and cancelling writes nothing.
  await form.getByLabel("Research output").fill(handoff);
  await form.getByRole("button", { name: "Parse and preview" }).click();
  await expect(form.getByRole("region", { name: "Research handoff preview" })).toBeVisible();
  await form.getByRole("button", { name: "Cancel" }).click();
  await expect(form.getByRole("region", { name: "Research handoff preview" })).toHaveCount(0);
  expect(await jobs(page)).toEqual(jobsBefore);
  expect(await applications(page)).toEqual(applicationsBefore);
  expect(await research(page, "sample:1")).toHaveLength(sampleResearchBefore);

  // C: preview, matching, review, and save.
  await form.getByLabel("Research output").fill(handoff);
  await form.getByRole("button", { name: "Parse and preview" }).click();
  const preview = form.getByRole("region", { name: "Research handoff preview" });
  await expect(preview.getByRole("note")).toContainText("It is not verified employer evidence");
  const existing = preview.getByRole("region", { name: "Research opportunity 1" });
  await expect(existing).toContainText("Existing job: Product Reliability Engineer");
  await expect(existing).toContainText("Already applied:"); // E
  await expect(existing.getByLabel("Decision for opportunity 1")).toHaveValue("attach:sample:1");
  const fresh = preview.getByRole("region", { name: "Research opportunity 2" });
  await expect(fresh.getByLabel("Decision for opportunity 2")).toHaveValue("create");
  await expect(fresh.getByLabel("Employer", { exact: true })).toHaveValue("Synthetic Research Org");
  await fresh.getByLabel("Location", { exact: true }).fill("Portland, OR 97204");
  const possible = preview.getByRole("region", { name: "Research opportunity 3" });
  await expect(possible).toContainText("Possible duplicate: Product Reliability Engineer");
  await expect(possible.getByLabel("Decision for opportunity 3")).toHaveValue("skip");
  await preview.getByRole("button", { name: "Save reviewed research" }).click();
  const result = form.getByRole("region", { name: "Research handoff result" });
  await expect(result.getByRole("status")).toHaveText("Saved 2 opportunities. Skipped 1. No applications were created or submitted.");
  await expect(result.getByRole("link", { name: `Tailor ${newTitle}` })).toBeVisible();

  const jobsAfter = await jobs(page);
  expect(jobsAfter).toHaveLength(jobsBefore.length + 1);
  expect(jobsAfter.find((job) => job.id === "sample:1")).toEqual(sampleBefore);
  const created = jobsAfter.find((job) => job.title === newTitle)!;
  expect(created).toMatchObject({ sourceKind: "pasted", status: "new" });
  expect(await applications(page)).toEqual(applicationsBefore); // F: importing never creates or submits applications.
  expect(await research(page, "sample:1")).toHaveLength(sampleResearchBefore + 1);
  expect(await research(page, created.id)).toHaveLength(1);

  // D: re-importing the same handoff defaults to skip and writes nothing.
  await result.getByRole("button", { name: "Import another handoff" }).click();
  await form.getByLabel("Research output").fill(handoff);
  await form.getByRole("button", { name: "Parse and preview" }).click();
  await expect(preview).toContainText("This exact text was saved before");
  for (const number of [1, 2, 3]) await expect(preview.getByLabel(`Decision for opportunity ${number}`)).toHaveValue("skip");
  await expect(preview.getByRole("region", { name: "Research opportunity 2" })).toContainText(`Existing job: ${newTitle}`);
  await preview.getByRole("button", { name: "Save reviewed research" }).click();
  await expect(result.getByRole("status")).toContainText("Nothing was saved.");
  expect(await jobs(page)).toEqual(jobsAfter);
  expect(await applications(page)).toEqual(applicationsBefore);
  expect(await research(page, created.id)).toHaveLength(1);

  // Persistence after reload; research remains distinct from the job's own evidence.
  await page.reload();
  await page.getByRole("button", { name: "All jobs", exact: true }).click();
  const createdCard = page.getByRole("article").filter({ has: page.getByRole("heading", { name: newTitle }) });
  await expect(createdCard).toContainText("Research attached (1; assistant-generated, unverified)");

  // Requirements panel offers research qualifications only for explicit confirmation.
  await page.goto(`/resume?jobId=${encodeURIComponent(created.id)}`);
  const requirements = page.getByRole("region", { name: "Job requirements" });
  await expect(requirements).toContainText("Research-reported qualifications (assistant-generated; unverified)");
  await expect(requirements).toContainText(requiredQualification);
  await expect(requirements).toContainText("Synthetic concern about on-call load.");

  // F and G: the API refuses unconfirmed submissions and unconfirmed historical times.
  const unconfirmed = await page.request.post("/api/applications", { data: { action: "create", jobId: created.id, type: "SUBMITTED" } });
  expect(unconfirmed.status()).toBe(400);
  const unconfirmedTime = await page.request.post("/api/applications", {
    data: { action: "create", jobId: created.id, type: "SUBMITTED", occurredAt: "2026-01-05T17:30:00.000Z", confirmSubmitted: true },
  });
  expect(unconfirmedTime.status()).toBe(400);
  expect(await applications(page)).toEqual(applicationsBefore);

  // Today: the new job awaits review and its research follow-up date is due.
  await page.goto("/job-discovery");
  await page.getByRole("button", { name: "Today", exact: true }).click();
  await expect(page.getByRole("region", { name: "Awaiting review" })).toContainText(newTitle);
  await expect(page.getByRole("region", { name: "Follow-ups due" })).toContainText(newTitle);

  // G: recording a historical submission in the UI requires both confirmations.
  await page.getByRole("button", { name: "All jobs", exact: true }).click();
  const pastedSection = page.getByRole("region", { name: `Pasted job ${created.id}` });
  await pastedSection.getByText("Record application attempt", { exact: true }).click();
  await pastedSection.getByLabel("Application event").selectOption("SUBMITTED");
  const record = pastedSection.getByRole("button", { name: "Record attempt" });
  await expect(record).toBeDisabled();
  await pastedSection.getByLabel("I confirm I actually submitted this application to the employer.").check();
  await expect(record).toBeEnabled();
  await pastedSection.getByLabel("When it happened (optional)").fill("2026-01-05T09:30");
  await expect(record).toBeDisabled();
  await pastedSection.getByLabel(/I confirm the submission date and time entered above/).check();
  await record.click();
  await expect(page.getByRole("article").filter({ has: page.getByRole("heading", { name: newTitle }) })).toContainText("Application history: EXACT");

  const recorded = (await applications(page)).find((item) => item.opening.jobId === created.id)!;
  expect(recorded.events).toHaveLength(1);
  expect(recorded.events[0]).toMatchObject({ type: "SUBMITTED" });
  expect(new Date(recorded.events[0]!.occurredAt!).getTime()).toBe(new Date(2026, 0, 5, 9, 30).getTime());

  // Follow-up planning appears in Today; applied jobs leave the review queues.
  await page.getByRole("button", { name: "Applied", exact: true }).click();
  const applicationCard = page.getByRole("article").filter({ hasText: created.id });
  await expect(applicationCard).toContainText("Status: SUBMITTED");
  await applicationCard.getByText("Plan a follow-up", { exact: true }).click();
  await applicationCard.getByLabel("Follow up on").fill("2026-01-06T09:00");
  await applicationCard.getByRole("button", { name: "Save follow-up" }).click();
  await expect(applicationCard.getByRole("button", { name: "Mark follow-up done" })).toBeVisible();

  await page.reload();
  await page.getByRole("button", { name: "Today", exact: true }).click();
  await expect(page.getByRole("region", { name: "Awaiting review" })).not.toContainText(newTitle);
  await expect(page.getByRole("region", { name: "Follow-ups due" })).toContainText(newTitle);
  await expect(page.getByRole("region", { name: "Awaiting employer response" })).toContainText(newTitle);
  expect((await applications(page)).filter((item) => item.opening.jobId === created.id)).toHaveLength(1);
});
