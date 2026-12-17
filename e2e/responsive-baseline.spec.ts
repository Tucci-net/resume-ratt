import { expect, test } from "@playwright/test";

const longSourceJobId = `job-${"x".repeat(160)}`;
const timestamp = "2026-01-02T00:00:00.000Z";
const viewportSizes = [
  { width: 375, height: 812 },
  { width: 768, height: 1024 },
  { width: 1280, height: 900 },
] as const;

const job = {
  id: `responsive-test:${longSourceJobId}`,
  companyName: "Example Employer",
  title: "Systems Engineer",
  providerId: "greenhouse",
  sourceId: "responsive-test",
  sourceJobId: longSourceJobId,
  sourceUrl: "https://example.com/jobs/responsive-test",
  applyUrl: "https://example.com/jobs/responsive-test",
  discoveredAt: timestamp,
  lastSeenAt: timestamp,
  status: "new",
};

const match = {
  classification: "REVIEW",
  technical_fit: "REVIEW",
  seniority_fit: "Unknown",
  location_fit: "UNKNOWN",
  compensation_fit: "Unknown",
  employment_type: null,
  verified_open: "NOT_VERIFIED",
  employer_verification: "UNVERIFIED",
  freshness: { source: "STALE", review: "RECHECK" },
  reasons: [],
  gaps: [],
};

const opportunity = {
  id: job.id,
  matchReasons: [],
  ambiguous: false,
  sightings: [{ job, match }],
};

const application = {
  id: "00000000-0000-4000-8000-000000000001",
  profileId: "synthetic-e2e-user",
  createdAt: timestamp,
  createdBy: "USER",
  opening: {
    employerName: job.companyName,
    title: job.title,
    jobId: job.id,
    providerId: job.providerId,
    sourceId: job.sourceId,
    sourceJobId: job.sourceJobId,
    sourceUrl: job.sourceUrl,
    applyUrl: job.applyUrl,
    discoveredAt: timestamp,
    lastSeenAt: timestamp,
  },
  events: [
    {
      id: "00000000-0000-4000-8000-000000000002",
      type: "SUBMITTED",
      recordedAt: timestamp,
    },
    {
      id: "00000000-0000-4000-8000-000000000003",
      type: "STATUS_RECORDED",
      status: "INTERVIEWING",
      recordedAt: timestamp,
    },
  ],
};

async function mockInbox(page: import("@playwright/test").Page, applications: unknown[] = []) {
  await page.route("**/api/job-discovery", (route) =>
    route.fulfill({
      json: {
        sources: [],
        states: [],
        opportunities: [opportunity],
        applications,
      },
    }),
  );
}

async function expectNoHorizontalOverflow(page: import("@playwright/test").Page) {
  await expect.poll(() =>
    page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0);
}

test("long Job Discovery identifiers do not overflow narrow viewports", async ({ page }) => {
  await mockInbox(page);
  await page.goto("/job-discovery");
  await expect(page.getByRole("heading", { name: job.title })).toBeVisible();

  for (const width of [375, 768]) {
    await page.setViewportSize({ width, height: width === 375 ? 812 : 1024 });
    await expectNoHorizontalOverflow(page);
  }
});

test("populated application history remains usable without horizontal overflow", async ({ page }) => {
  await mockInbox(page, [application]);
  await page.goto("/job-discovery");
  await page.setViewportSize({ width: 375, height: 812 });
  await page.getByRole("button", { name: "Applied", exact: true }).click();
  await expect(page.getByRole("heading", { name: job.title })).toBeVisible();

  await page.getByText("Record application status").click();
  await page.getByText("Event history (2)").click();
  const interviewingEvent = page
    .getByRole("listitem")
    .filter({ hasText: "STATUS_RECORDED · INTERVIEWING" });
  await interviewingEvent.getByText("Correct or retract event").click();
  await expect(interviewingEvent.getByLabel("Reason")).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await page.setViewportSize({ width: 768, height: 1024 });
  await expectNoHorizontalOverflow(page);
});

test("dashboard navigation remains visible at mobile, tablet, and desktop widths", async ({ page }) => {
  await page.goto("/resume");
  const links = ["Job discovery", "Career profile", "Search strategy", "Resume builder"];

  for (const { width, height } of viewportSizes) {
    await page.setViewportSize({ width, height });
    for (const name of links) {
      await expect(page.getByRole("link", { name, exact: true })).toBeVisible();
    }
    await expectNoHorizontalOverflow(page);
  }
});

test("general header links remain available and fit at mobile, tablet, and desktop widths", async ({ page }) => {
  await page.goto("/");
  const header = page.locator("header").first();
  const links = ["Home", "Career profile", "Resume builder", "Log in"];

  for (const { width, height } of viewportSizes) {
    await page.setViewportSize({ width, height });
    for (const name of links) {
      await expect(header.getByRole("link", { name, exact: true })).toBeVisible();
    }
    await expect.poll(() =>
      header.evaluate((element) => element.scrollWidth - element.clientWidth),
    ).toBeLessThanOrEqual(0);
  }
});

test("resume preview scales without page overflow at mobile, tablet, and desktop widths", async ({ page }) => {
  await page.goto("/resume");
  await expect(page.locator(".resume-page-viewport")).toBeVisible();
  await page.getByLabel("Full name").fill("Synthetic Responsive Test");
  await page.getByRole("button", { name: "Add role", exact: true }).click();
  await page.getByLabel("Job title").fill(`Systems Engineer ${"x".repeat(80)}`);
  await page.getByPlaceholder("Company name").fill("Example Employer");

  for (const { width, height } of viewportSizes) {
    await page.setViewportSize({ width, height });
    await expectNoHorizontalOverflow(page);
    const previewWidth = await page.locator(".resume-page-viewport").evaluate(
      (element) => element.clientWidth,
    );
    expect(previewWidth).toBeLessThanOrEqual(width);
  }
});

test("verification dialog is named and viewport-safe at mobile, tablet, and desktop widths", async ({ page }) => {
  await mockInbox(page);
  await page.goto("/job-discovery");

  for (const { width, height } of viewportSizes) {
    await page.setViewportSize({ width, height });
    await page.getByRole("button", { name: "Record verification" }).click();
    const dialog = page.getByRole("dialog", { name: job.companyName });
    await expect(dialog).toBeVisible();
    const bounds = await dialog.boundingBox();
    expect(bounds).not.toBeNull();
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.y).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width);
    expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(height);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("button", { name: "Record verification" })).toBeFocused();
  }
});
