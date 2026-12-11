import { expect, test } from "@playwright/test";

test("refreshes and reviews jobs in the discovery inbox", async ({ page }) => {
  test.skip(process.env.RESUME_RATT_E2E_PRODUCTION === "true", "Discovery is development-only.");
  let status = "new";
  let pull: number | null = null;
  let pullReason: string | null = null;
  let refreshed = false;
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
