import { expect, test } from "@playwright/test";
import { createResumeSnapshot } from "../lib/resume/lifecycle";
import { createInitialResumeDraftStore, RESUME_DRAFT_STORAGE_KEY } from "../lib/resume/persistence";

test("filters and pages stored jobs and historical application attempts", async ({ page }) => {
  test.skip(process.env.RESUME_RATT_E2E_PRODUCTION === "true", "Discovery is development-only.");
  const timestamp = "2026-01-02T00:00:00Z";
  const opportunities = Array.from({ length: 22 }, (_, index) => {
    const providerId = index < 20 ? "greenhouse" : "lever";
    return {
      id: `${providerId}:${index}`, matchReasons: [], ambiguous: false,
      applicationReview: { relation: "NO_KNOWN_APPLICATION", reasons: [], applicationIds: [], visibility: "NORMAL" },
      sightings: [{
        job: {
          id: `${providerId}:${index}`, companyName: "Example", title: `Software Engineer ${index + 1}`,
          description: "Hospital systems", location: "Portland, OR", providerId, sourceId: providerId,
          sourceJobId: String(index), sourceUrl: `https://example.com/job/${index}`,
          applyUrl: `https://example.com/job/${index}`, discoveredAt: timestamp, lastSeenAt: timestamp,
          status: "new", compensation: { currency: "USD", interval: "year", minimum: 80000 },
        },
        match: {
          classification: "REVIEW", technical_fit: "REVIEW", seniority_fit: "Unknown",
          location_fit: "PREFERRED", compensation_fit: "Unknown", employment_type: null,
          verified_open: "NOT_VERIFIED", employer_verification: "UNVERIFIED",
          freshness: { source: "RECENT", review: "RECENT_SOURCE" }, reasons: [], gaps: [],
        },
      }],
    };
  });
  const applications = (["STARTED", "SUBMITTED"] as const).map((type, index) => ({
    id: `00000000-0000-4000-8000-00000000000${index + 1}`, profileId: "synthetic-e2e-user",
    createdAt: timestamp, createdBy: "USER",
    opening: { sourceKind: "pasted", jobId: `pasted:${index}`, title: `Historical attempt ${index + 1}`,
      description: "Original text", discoveredAt: timestamp, lastSeenAt: timestamp },
    events: [{ id: `00000000-0000-4000-8000-00000000001${index}`, type, recordedAt: timestamp }],
  }));
  await page.route("**/api/job-discovery", (route) => route.fulfill({ json: {
    sources: [], states: [], opportunities, applications,
    discoveryRoleFamilies: [{ id: "software", label: "Software", terms: ["Software Engineer"] }],
  } }));
  await page.goto("/job-discovery");
  await page.getByRole("button", { name: "All jobs" }).click();
  await page.getByLabel("Search title, employer or description").fill("hospital");
  await page.getByLabel("Source or provider").selectOption("provider:greenhouse");
  await page.getByLabel("Location contains").fill("Portland");
  await page.getByLabel("Career / role family").selectOption("software");
  await page.getByLabel("Compensation").selectOption("known");
  await page.getByLabel("Page size").selectOption("10");
  await expect(page.getByLabel("Inbox pagination")).toContainText("Showing 1–10 of 20");
  await page.getByRole("button", { name: "Next page" }).click();
  await expect(page.getByRole("heading", { name: "Software Engineer 11" })).toBeVisible();
  await expect(page.getByLabel("Inbox pagination")).toContainText("Showing 11–20 of 20");
  await expect(page.getByLabel("Search title, employer or description")).toHaveValue("hospital");
  await expect(page.getByLabel("Career / role family")).toHaveValue("software");
  await expect(page.getByRole("button", { name: "Next page" })).toBeDisabled();
  await page.getByRole("button", { name: "Previous page" }).click();
  await expect(page.getByRole("heading", { name: "Software Engineer 1", exact: true })).toBeVisible();
  await page.getByLabel("Search title, employer or description").fill("not present");
  await expect(page.getByText("No jobs in this view.")).toBeVisible();

  await page.getByRole("button", { name: "Applied", exact: true }).click();
  await page.getByRole("button", { name: "Reset filters" }).click();
  await expect(page.getByLabel("Inbox pagination")).toContainText("2 application attempts");
  await page.getByLabel("Application status").selectOption("SUBMITTED");
  await expect(page.getByRole("heading", { name: "Historical attempt 2" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Historical attempt 1" })).toHaveCount(0);
  await page.getByLabel("Compensation").selectOption("known");
  await expect(page.getByText("Included because filter metadata is unknown; review this result.")).toBeVisible();
  await page.getByLabel("Include unknown metadata when filtering").uncheck();
  await expect(page.getByText("No application attempts match this view.")).toBeVisible();
});

test("refreshes and reviews jobs in the discovery inbox", async ({ page }) => {
  test.skip(process.env.RESUME_RATT_E2E_PRODUCTION === "true", "Discovery is development-only.");
  let status = "new";
  let pull: number | null = null;
  let pullReason: string | null = null;
  let refreshed = false;
  let applicationReview: { relation: "EXACT" | "PROBABLE"; reasons: string[]; applicationIds: string[]; visibility: "SUPPRESSED" | "NORMAL" } | undefined;
  await page.route("**/api/job-discovery", async (route) => {
    if (route.request().method() === "POST") refreshed = true;
    if (route.request().method() === "PATCH") {
      const body = route.request().postDataJSON();
      if ("status" in body) status = body.status;
      else { pull = body.pull; pullReason = body.pull_reason; }
    }
    await route.fulfill({
      json: {
        sources: [{
          id: "sample", companyName: "Example", providerId: "greenhouse",
          boardId: "sample", careersUrl: "https://example.com/careers",
          enabled: true, priority: "normal", tags: [],
        }],
        states: refreshed ? [{
          sourceId: "sample", lastAttemptAt: "2026-01-02T00:00:00Z",
          lastSuccessfulAt: "2026-01-02T00:00:00Z",
        }] : [],
        opportunities: refreshed ? [{
          id: "sample:1", matchReasons: [], ambiguous: false, sightings: [{
          job: {
            id: "sample:1", companyName: "Example", title: "Accountant",
            providerId: "greenhouse", sourceId: "sample", sourceJobId: "1",
            sourceUrl: "https://example.com/job", applyUrl: "https://example.com/job",
            discoveredAt: "2026-01-02T00:00:00Z", lastSeenAt: "2026-01-02T00:00:00Z",
            status,
            ...(pull === null ? {} : { pull }),
            ...(pullReason === null ? {} : { pull_reason: pullReason }),
          },
          match: {
            classification: "REVIEW", technical_fit: "REVIEW", seniority_fit: "Unknown",
            location_fit: "UNKNOWN", compensation_fit: "Unknown", employment_type: null,
            verified_open: "NOT_VERIFIED", employer_verification: "UNVERIFIED", freshness: { source: "STALE", review: "RECHECK" },
            reasons: ["Title matches: Accountant"], gaps: [],
          },
          }],
          applicationReview,
        }] : [],
      },
    });

  });
  await page.goto("/job-discovery");
  await expect(page.getByText("1 enabled", { exact: false })).toBeVisible();
  await page.getByRole("button", { name: "Refresh Jobs" }).click();
  await expect(page.getByRole("heading", { name: "Accountant" })).toBeVisible();
  await expect(page.getByText("Assessment unavailable; legacy results are shown below.")).toBeVisible();
  await expect(page.getByText("Title matches: Accountant", { exact: false })).toBeVisible();
  await page.getByRole("combobox", { name: "Pull", exact: true }).selectOption("5");
  await page.getByLabel("Pull reason (optional)").fill("Love the product");
  await page.getByRole("button", { name: "Save Pull" }).click();
  await expect.poll(() => pull).toBe(5);
  expect(pullReason).toBe("Love the product");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByRole("button", { name: "Saved", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Accountant" })).toBeVisible();
  await page.getByRole("button", { name: "Dismiss", exact: true }).click();
  await page.getByRole("button", { name: "Dismissed", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Accountant" })).toBeVisible();
  status = "new";
  applicationReview = { relation: "EXACT", reasons: ["Recorded source identity"], applicationIds: [], visibility: "SUPPRESSED" };
  await page.reload();
  await expect(page.getByText("No jobs in this view.")).toBeVisible();
  await page.getByLabel("Show previously applied opportunities").check();
  await expect(page.getByRole("heading", { name: "Accountant" })).toBeVisible();
  applicationReview = { relation: "PROBABLE", reasons: ["Identity needs review"], applicationIds: [], visibility: "NORMAL" };
  await page.reload();
  await expect(page.getByRole("heading", { name: "Accountant" })).toBeVisible();
  await expect(page.getByText("Application history: PROBABLE")).toBeVisible();
});

test("persists discovery status through the real API and a failed refresh", async ({ page }) => {
  test.skip(process.env.RESUME_RATT_E2E_PRODUCTION === "true", "Discovery is development-only.");
  await page.goto("/job-discovery");
  await expect(page.getByRole("heading", { name: "Product Reliability Engineer" })).toBeVisible();
  await page.getByText("Read-time assessment", { exact: false }).click();
  await expect(page.getByText("Compensation constraint: UNKNOWN")).toBeVisible();
  await expect(page.getByText("Employer affinity: UNKNOWN")).toBeVisible();
  await expect(page.getByText("Technical fit:", { exact: false })).toBeVisible();
  await expect(page.getByText("Board sighting is stale; refresh or recheck")).toBeVisible();
  await page.getByRole("combobox", { name: "Pull", exact: true }).selectOption("4");
  await page.getByLabel("Pull reason (optional)").fill("Local infrastructure");
  await page.getByRole("button", { name: "Save Pull" }).click();
  await expect(page.getByRole("button", { name: "Save Pull" })).toBeEnabled();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByRole("button", { name: "Saved", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Product Reliability Engineer" })).toBeVisible();
  await page.getByRole("button", { name: "Record verification" }).click();
  await page.getByLabel("URL you checked").fill("https://example.com/job");
  await page.getByLabel("I confirm this is an employer-authoritative source.").check();
  await page.getByLabel("Stable employer ID").fill("sample-employer");
  await page.getByLabel("I confirm this is the same opening.").check();
  await page.getByLabel("I confirm the source explicitly reports this opening is open.").check();
  await page.getByRole("dialog").getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Manual check found an active application path")).toBeVisible();
  await expect(page.getByText("Employer source verified — user attested")).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "Saved", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Product Reliability Engineer" })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Pull", exact: true })).toHaveValue("4");
  await expect(page.getByLabel("Pull reason (optional)")).toHaveValue("Local infrastructure");
  await expect(page.getByText("Employer source verified — user attested")).toBeVisible();
  await page.getByText("Verification history (1)").click();
  await page.getByRole("button", { name: "Correct observation" }).click();
  await page.getByLabel("What did you observe?").selectOption("UNAVAILABLE_OR_NOT_FOUND");
  await page.getByLabel("URL you checked").fill("https://example.com/job");
  await page.getByRole("dialog").getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Employer source not verified")).toBeVisible();
  await page.getByLabel("Retraction reason").fill("Wrong observation");
  await page.getByRole("button", { name: "Retract observation" }).click();
  await expect(page.getByText("Verification history (3)")).toBeVisible();
  await expect(page.getByText("Employer source not verified")).toBeVisible();
  const invalid = await page.request.patch("/api/job-discovery", {
    data: { id: "sample:1", pull: 6, pull_reason: null },
  });
  expect(invalid.status()).toBe(400);

  await page.getByRole("button", { name: "Refresh Jobs" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText('Provider "ashby" is not implemented.');
  await expect(page.getByRole("heading", { name: "Product Reliability Engineer" })).toBeVisible();
  const response = await page.request.get("/api/job-discovery");
  expect(response.ok()).toBe(true);
  const persisted = await response.json() as {
    jobs: Array<{ job: { status: string } }>;
  };
  expect(persisted.jobs[0]?.job.status).toBe("saved");
});

test("records an application and explicitly links a browser-local resume snapshot", async ({ page }) => {
  test.skip(process.env.RESUME_RATT_E2E_PRODUCTION === "true", "Application history is development-only.");
  const saved = await page.request.patch("/api/job-discovery", { data: { id: "sample:1", status: "saved" } });
  expect(saved.ok()).toBe(true);
  const store = createInitialResumeDraftStore();
  store.snapshots = [createResumeSnapshot(store.drafts[0]!, [], "unrelated-free-text", "2026-01-01T00:00:00Z", "snapshot-e2e")];
  await page.goto("/job-discovery");
  await page.evaluate(({ key, value }) => localStorage.setItem(key, value), {
    key: RESUME_DRAFT_STORAGE_KEY, value: JSON.stringify(store),
  });
  await page.reload();
  await page.getByRole("button", { name: "Saved", exact: true }).click();
  await page.getByText("Record application attempt").click();
  await page.getByLabel("Application event").selectOption("SUBMITTED");
  await expect(page.getByRole("button", { name: "Record attempt" })).toBeDisabled();
  await page.getByLabel("I confirm I actually submitted this application to the employer.").check();
  await page.getByLabel("Résumé snapshot (optional)").selectOption("snapshot-e2e");
  await page.getByLabel("Application role family").selectOption("systems-integration");
  await page.getByLabel("Application career lane").selectOption("bridge");
  await page.getByLabel("Application tier").selectOption("primary");
  await page.getByLabel("Referral status").selectOption("YES");
  await page.getByLabel("Application channel").selectOption("EMPLOYER_SITE");
  await page.getByText("Descriptive tags (optional, overlapping)").click();
  await page.getByLabel("Networking (skill)").check();
  await page.getByLabel("Audio-video over IP (tag)").check();
  await page.getByRole("button", { name: "Record attempt" }).click();
  await expect(page.getByText("Application history: EXACT", { exact: false })).toBeVisible();
  await expect(page.getByText("Reappearance coverage unknown; review", { exact: false })).toBeVisible();

  await page.getByRole("button", { name: "Applied", exact: true }).click();
  await expect(page.getByText("available in this browser", { exact: false })).toBeVisible();
  await expect(page.getByText("Application-time context · Systems Integration")).toBeVisible();
  await page.getByText("Application-time context · Systems Integration").click();
  await expect(page.getByText("Referral: YES · Application channel: EMPLOYER_SITE")).toBeVisible();
  await page.getByText("Record application status").click();
  await page.getByLabel("New event").selectOption("REJECTED");
  await page.getByRole("button", { name: "Save event" }).click();
  await expect(page.getByText("Status: REJECTED", { exact: false })).toBeVisible();
  await page.getByText("Event history (2)").click();
  await expect(page.getByText("Occurred: unknown", { exact: false }).first()).toBeVisible();
  const rejection = page.locator("li").filter({ hasText: "STATUS_RECORDED · REJECTED" });
  await rejection.getByText("Correct or retract event").click();
  await rejection.getByLabel("Correction").selectOption("INTERVIEWING");
  await rejection.getByLabel("Reason").fill("Correct the status");
  await rejection.getByRole("button", { name: "Save correction" }).click();
  await expect(page.getByText("Status: INTERVIEWING", { exact: false })).toBeVisible();
  const correction = page.locator("li").filter({ hasText: "CORRECTION · INTERVIEWING" });
  await correction.getByText("Correct or retract event").click();
  await correction.getByLabel("Reason").fill("Retract the correction");
  await correction.getByRole("button", { name: "Retract event" }).click();
  await expect(page.getByText("Status: SUBMITTED", { exact: false })).toBeVisible();
  await page.evaluate((key) => localStorage.removeItem(key), RESUME_DRAFT_STORAGE_KEY);
  await page.reload();
  await page.getByRole("button", { name: "Applied", exact: true }).click();
  await expect(page.getByText("unresolved in this browser", { exact: false })).toBeVisible();
  const response = await page.request.get("/api/applications");
  expect(response.ok()).toBe(true);
  const history = await response.json() as { profileId: string; applications: Array<{
    resumeSnapshot?: { id: string };
    applicationContext?: {
      classification: { roleFamilyId?: string; roleFamilyLabel?: string; tags: Array<{ entityType: string; id: string }> };
      referral: string;
      applicationChannel: string;
      assessmentSnapshot: { assessment: { attainability: { signals: { roleFamily: { state: string } } } } };
    };
  }> };
  expect(history.profileId).toBe("synthetic-e2e-user");
  expect(history.applications[0]?.resumeSnapshot?.id).toBe("snapshot-e2e");
  expect(history.applications[0]?.applicationContext).toMatchObject({
    classification: {
      roleFamilyId: "systems-integration",
      roleFamilyLabel: "Systems Integration",
      tags: [
        { entityType: "skill", id: "networking" },
        { entityType: "tag", id: "av-ip" },
      ],
    },
    referral: "YES",
    applicationChannel: "EMPLOYER_SITE",
  });
  expect(history.applications[0]?.applicationContext?.assessmentSnapshot.assessment.attainability.signals.roleFamily.state).toBe("UNKNOWN");
});
