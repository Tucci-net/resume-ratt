import { expect, test } from "@playwright/test";
import { RESUME_DRAFT_STORAGE_KEY } from "../lib/resume/persistence";

test("reviews and saves pasted text before tailoring the same job after reload", async ({ page }) => {
  test.skip(process.env.RESUME_RATT_E2E_PRODUCTION === "true", "Job discovery is development-only.");
  const description = "  Build thoughtful software.\n\nUse TypeScript to improve access.  \n";
  await page.goto("/job-discovery");
  const initial = await (await page.request.get("/api/job-discovery")).json() as { jobs: unknown[] };
  await page.getByText("Paste a job description", { exact: true }).click();
  await page.getByLabel("Job title (required)").fill("Synthetic Accessibility Engineer");
  await page.getByLabel("Job description (required)").fill(description);
  await page.getByRole("button", { name: "Review pasted job" }).click();
  const review = page.getByRole("region", { name: "Review pasted job" });
  await expect(review).toContainText("Employer: Not provided");
  await expect(review.getByText(description, { exact: true })).toBeVisible();
  const beforeSave = await (await page.request.get("/api/job-discovery")).json() as { jobs: unknown[] };
  expect(beforeSave.jobs).toHaveLength(initial.jobs.length);
  await review.getByRole("button", { name: "Edit details" }).click();
  await expect(page.getByLabel("Job description (required)")).toHaveValue(description);
  await page.getByRole("button", { name: "Review pasted job" }).click();
  await review.getByRole("button", { name: "Save pasted job" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Job saved" })).toBeVisible();
  const tailorLink = page.getByRole("link", { name: "Tailor saved job" });
  const href = await tailorLink.getAttribute("href");
  expect(href).toBeTruthy();
  const id = new URL(href!, "http://localhost").searchParams.get("jobId");
  expect(id).toMatch(/^pasted:/);
  const stored = await (await page.request.get(`/api/job-discovery?jobId=${encodeURIComponent(id!)}`)).json();
  expect(stored).toMatchObject({ id, sourceKind: "pasted", description });
  expect(stored).not.toHaveProperty("companyName");
  expect(stored).not.toHaveProperty("providerId");
  expect(stored).not.toHaveProperty("sourceUrl");
  expect(stored).not.toHaveProperty("applyUrl");
  expect(stored).not.toHaveProperty("requisitionId");
  const originalJobStatus = stored.status;
  const applicationsBefore = await (await page.request.get("/api/applications")).json();
  const invalid = await page.request.post("/api/job-discovery/pasted", {
    data: { title: "Engineer", description: "Text", providerId: "lever" },
  });
  expect(invalid.status()).toBe(400);
  await page.reload();
  const saved = page.getByRole("article").filter({ hasText: "Synthetic Accessibility Engineer" });
  await expect(saved).toContainText("Pasted description; source freshness unknown");
  await expect(saved).toContainText("Employer not provided");
  await saved.getByRole("link", { name: "Tailor this job" }).click();
  const selected = page.getByRole("region", { name: "Selected job" });
  await expect(selected).toContainText("Employer not provided · Synthetic Accessibility Engineer");
  await expect(selected).toContainText("Source: Pasted by you");
  await expect(selected).toContainText(id!);
  await expect(selected.getByText(description, { exact: true })).toBeVisible();
  await selected.getByRole("button", { name: "Create job-specific draft" }).click();
  const draftId = new URL(page.url()).searchParams.get("draftId");
  expect(draftId).toBeTruthy();
  await page.reload();
  await expect(page.getByRole("region", { name: "Selected job" })).toContainText(id!);
  await expect(page.getByLabel("Resume draft")).toHaveValue(draftId!);

  await page.goto("/job-discovery");
  const savedJobCard = page.getByRole("region", { name: `Pasted job ${id}` });
  await savedJobCard.getByText("Record application attempt", { exact: true }).click();
  const applicationDetails = savedJobCard.getByRole("region", { name: "Application details to record" });
  await expect(applicationDetails).toContainText(id!);
  await expect(applicationDetails).toContainText(description);
  const localDataBeforeApplications = await page.evaluate(() => ({
    careerLibrary: localStorage.getItem("resume-ratt:career-library"),
  }));
  await savedJobCard.getByLabel("Application event").selectOption("STARTED");
  await savedJobCard.getByRole("button", { name: "Record attempt" }).click();
  await expect(savedJobCard.getByRole("alert")).toHaveCount(0);
  let applicationStore = await (await page.request.get("/api/applications")).json();
  expect(applicationStore.applications).toHaveLength(applicationsBefore.applications.length + 1);
  const firstPastedApplication = applicationStore.applications.find((application: { opening: { jobId: string } }) =>
    application.opening.jobId === id,
  );
  expect(firstPastedApplication).toMatchObject({
    opening: { sourceKind: "pasted", jobId: id, title: "Synthetic Accessibility Engineer", description },
    events: [{ type: "STARTED" }],
  });
  expect(firstPastedApplication.opening).not.toHaveProperty("sourceUrl");

  await page.reload();
  const sameJob = page.getByRole("region", { name: `Pasted job ${id}` });
  await sameJob.getByText("Record application attempt", { exact: true }).click();
  await sameJob.getByLabel("Application event").selectOption("SUBMITTED");
  await sameJob.getByLabel("I confirm I actually submitted this application to the employer.").check();
  await sameJob.getByRole("button", { name: "Record attempt" }).click();
  await expect(sameJob.getByLabel("I confirm I actually submitted this application to the employer.")).not.toBeChecked();
  applicationStore = await (await page.request.get("/api/applications")).json();
  const pastedAttempts = applicationStore.applications.filter((application: { opening: { jobId: string } }) =>
    application.opening.jobId === id,
  );
  expect(pastedAttempts).toHaveLength(2);
  expect(pastedAttempts.map((application: { opening: { jobId: string } }) => application.opening.jobId)).toEqual([id, id]);
  expect(pastedAttempts[1].events).toMatchObject([{ type: "SUBMITTED" }]);

  const libraryBeforeSnapshot = await page.evaluate(() => localStorage.getItem("resume-ratt:career-library"));
  const draftsBeforeSnapshot = await page.evaluate((key) => {
    const store = JSON.parse(localStorage.getItem(key) ?? "{}") as {
      drafts: Array<{ id: string; resume: unknown }>;
      snapshots: unknown[];
    };
    return { drafts: store.drafts, snapshotCount: store.snapshots.length };
  }, RESUME_DRAFT_STORAGE_KEY);
  await page.goto(`/resume?jobId=${encodeURIComponent(id!)}&draftId=${encodeURIComponent(draftId!)}`);
  const snapshotButton = page.getByRole("button", { name: "Create Submitted Snapshot" });
  await snapshotButton.click();
  await expect(page.getByRole("status").filter({ hasText: "Submitted Snapshot created" })).toBeVisible();
  const snapshotData = await page.evaluate((key) => {
    const store = JSON.parse(localStorage.getItem(key) ?? "{}") as {
      drafts: unknown[];
      snapshots: Array<{ id: string; targetApplicationId: string }>;
    };
    return store;
  }, RESUME_DRAFT_STORAGE_KEY);
  expect(snapshotData.snapshots).toHaveLength(draftsBeforeSnapshot.snapshotCount + 1);
  const handoffSnapshot = snapshotData.snapshots.find((snapshot) => snapshot.targetApplicationId === id)!;
  expect(handoffSnapshot.id).toBeTruthy();
  await snapshotButton.click();
  await expect(page.getByRole("status").filter({ hasText: "Unchanged snapshot already existed; reused it" })).toBeVisible();
  expect(await page.evaluate((key) => {
    const store = JSON.parse(localStorage.getItem(key) ?? "{}") as { snapshots: unknown[] };
    return store.snapshots.length;
  }, RESUME_DRAFT_STORAGE_KEY)).toBe(draftsBeforeSnapshot.snapshotCount + 1);
  await page.reload();
  expect(await page.evaluate(({ key, targetId }) => {
    const store = JSON.parse(localStorage.getItem(key) ?? "{}") as {
      snapshots: Array<{ id: string; targetApplicationId: string }>;
    };
    return store.snapshots.find((snapshot) => snapshot.targetApplicationId === targetId)?.id;
  }, { key: RESUME_DRAFT_STORAGE_KEY, targetId: id })).toBe(handoffSnapshot.id);
  await page.getByRole("button", { name: "Create Submitted Snapshot" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Unchanged snapshot already existed; reused it" })).toBeVisible();
  const handoff = page.getByRole("region", { name: "Application History handoff" });
  await expect(handoff).toBeVisible();
  const startedAttempt = pastedAttempts.find((application: { events: Array<{ type: string }> }) =>
    application.events[0]?.type === "STARTED",
  );
  expect(startedAttempt).toBeTruthy();
  await handoff.getByLabel("Existing application attempt").selectOption(startedAttempt.id);
  await handoff.getByRole("button", { name: "Link snapshot to this attempt" }).click();
  await expect(handoff.getByRole("status").filter({ hasText: "Snapshot linked to the selected application attempt" })).toBeVisible();
  const submissionMoment = new Date(Date.now() - 3_600_000);
  submissionMoment.setSeconds(0, 0);
  const localSubmissionMoment = new Date(submissionMoment.getTime() - submissionMoment.getTimezoneOffset() * 60_000)
    .toISOString().slice(0, 16);
  await handoff.getByLabel("I confirm this application was submitted to the employer.").check();
  await handoff.getByLabel("Submission occurrence date").fill(localSubmissionMoment);
  await expect(handoff.getByRole("button", { name: "Record SUBMITTED event" })).toBeDisabled();
  await handoff.getByLabel("I confirm the submission date and time entered above.").check();
  await handoff.getByRole("button", { name: "Record SUBMITTED event" }).click();
  await expect(handoff.getByRole("status").filter({ hasText: "SUBMITTED event recorded" })).toBeVisible();
  const linkedApplications = await (await page.request.get("/api/applications")).json();
  const linkedAttempt = linkedApplications.applications.find((application: { id: string }) =>
    application.id === startedAttempt.id,
  );
  expect(linkedApplications.applications.filter((application: { opening: { jobId: string } }) =>
    application.opening.jobId === id,
  )).toHaveLength(2);
  expect(linkedAttempt.events).toEqual(expect.arrayContaining([
    expect.objectContaining({ type: "RESUME_SNAPSHOT_LINKED", snapshot: expect.objectContaining({ id: handoffSnapshot.id }) }),
    expect.objectContaining({ type: "SUBMITTED", occurredAt: submissionMoment.toISOString() }),
  ]));
  expect(linkedAttempt.resumeSnapshot).toBeUndefined();
  expect(await page.evaluate((key) => localStorage.getItem(key), "resume-ratt:career-library")).toBe(libraryBeforeSnapshot);
  expect(await page.evaluate((key) => {
    const store = JSON.parse(localStorage.getItem(key) ?? "{}") as { drafts: Array<{ id: string; resume: unknown }> };
    return store.drafts;
  }, RESUME_DRAFT_STORAGE_KEY)).toEqual(draftsBeforeSnapshot.drafts);

  expect((await (await page.request.get(`/api/job-discovery?jobId=${encodeURIComponent(id!)}`)).json()).status)
    .toBe(originalJobStatus);
  await page.goto("/job-discovery");
  await page.reload();
  await page.getByRole("button", { name: "Applied", exact: true }).click();
  const recorded = page.getByRole("article").filter({ hasText: id! });
  await expect(recorded).toHaveCount(2);
  await expect(recorded.first()).toContainText("Application-time job description");
  await expect(recorded.first()).toContainText(description);
  await expect(recorded.first()).toContainText(id!);
  await expect(recorded.first()).toContainText("RESUME_SNAPSHOT_LINKED");
  await expect(recorded.first()).toContainText("SUBMITTED");
  expect(await (await page.request.get("/api/applications")).json()).not.toEqual(applicationsBefore);
  expect(await page.evaluate(() => localStorage.getItem("resume-ratt:career-library")))
    .toBe(localDataBeforeApplications.careerLibrary);
});

test("creates a STARTED attempt from the snapshot handoff without implying submission", async ({ page }) => {
  test.skip(process.env.RESUME_RATT_E2E_PRODUCTION === "true", "Job discovery is development-only.");
  await page.goto("/job-discovery");
  const response = await page.request.post("/api/job-discovery/pasted", {
    data: {
      title: "Synthetic Snapshot Handoff Engineer",
      description: "A distinct role used to verify snapshot-to-application handoff.",
    },
  });
  expect(response.ok()).toBe(true);
  const job = await response.json() as { id: string };
  const existing = await (await page.request.get("/api/applications")).json();
  expect(existing.applications.filter((application: { opening: { jobId: string } }) =>
    application.opening.jobId === job.id,
  )).toHaveLength(0);

  await page.goto(`/resume?jobId=${encodeURIComponent(job.id)}`);
  await page.getByRole("button", { name: "Create job-specific draft" }).click();
  await page.getByRole("button", { name: "Create Submitted Snapshot" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Submitted Snapshot created" })).toBeVisible();
  const handoff = page.getByRole("region", { name: "Application History handoff" });
  await expect(handoff).toBeVisible();
  await expect(handoff.getByRole("heading", { name: "Create an application attempt" })).toBeVisible();
  await expect(handoff.getByLabel("Initial application event")).toHaveValue("STARTED");
  await handoff.getByRole("button", { name: "Create STARTED attempt" }).click();
  await expect(handoff.getByRole("status").filter({ hasText: "STARTED application attempt created" })).toBeVisible();

  const applications = await (await page.request.get("/api/applications")).json();
  const attempts = applications.applications.filter((application: { opening: { jobId: string } }) =>
    application.opening.jobId === job.id,
  );
  expect(attempts).toHaveLength(1);
  expect(attempts[0].events).toMatchObject([{ type: "STARTED" }]);
  expect(attempts[0].events[0]).not.toHaveProperty("occurredAt");
  expect(attempts[0].resumeSnapshot?.id).toBeTruthy();
  expect(attempts[0].resumeSnapshot.id).not.toBe("");

  await page.goto("/job-discovery");
  await page.getByRole("button", { name: "Applied", exact: true }).click();
  const recordedAttempt = page.getByRole("article").filter({ hasText: job.id });
  await expect(recordedAttempt).toHaveCount(1);
  await expect(recordedAttempt).toContainText("Status: STARTED");
  await expect(recordedAttempt).not.toContainText("Status: SUBMITTED");
});
