import { expect, test } from "@playwright/test";

test("refreshes and reviews jobs in the discovery inbox", async ({ page }) => {
  test.skip(process.env.RESUME_RATT_E2E_PRODUCTION === "true", "Discovery is development-only.");
  let status = "new";
  let refreshed = false;
  await page.route("**/api/job-discovery", async (route) => {
    if (route.request().method() === "POST") refreshed = true;
    if (route.request().method() === "PATCH") {
      status = route.request().postDataJSON().status;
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
        jobs: refreshed ? [{
          job: {
            id: "sample:1", companyName: "Example", title: "Accountant",
            providerId: "greenhouse", sourceId: "sample", sourceJobId: "1",
            sourceUrl: "https://example.com/job", applyUrl: "https://example.com/job",
            discoveredAt: "2026-01-02T00:00:00Z", lastSeenAt: "2026-01-02T00:00:00Z",
            status,
          },
          match: { classification: "REVIEW", reasons: ["Title matches: Accountant"], gaps: [] },
        }] : [],
      },
    });

  });
  await page.goto("/job-discovery");
  await expect(page.getByText("1 enabled", { exact: false })).toBeVisible();
  await page.getByRole("button", { name: "Refresh Jobs" }).click();
  await expect(page.getByRole("heading", { name: "Accountant" })).toBeVisible();
  await expect(page.getByText("Title matches: Accountant", { exact: false })).toBeVisible();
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
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByRole("button", { name: "Saved", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Product Reliability Engineer" })).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "Saved", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Product Reliability Engineer" })).toBeVisible();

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
