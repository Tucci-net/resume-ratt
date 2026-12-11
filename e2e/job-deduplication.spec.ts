import { expect, test } from "@playwright/test";
import type { NormalizedJob } from "../lib/job-discovery/model";

test("groups duplicate sightings without combining their review state", async ({ page }) => {
  test.skip(process.env.RESUME_RATT_E2E_PRODUCTION === "true", "Discovery is development-only.");
  try {
    await page.goto("/job-discovery");
    await page.getByRole("button", { name: "Dismissed", exact: true }).click();
    const opportunity = page.locator("article").filter({ has: page.getByRole("heading", { name: "Duplicate Test Engineer" }) });
    await expect(opportunity).toHaveCount(1);
    await expect(opportunity.getByText("Grouped 2 sightings", { exact: false })).toBeVisible();
    const first = opportunity.getByRole("region", { name: "Sighting duplicate-a: 123" });
    const second = opportunity.getByRole("region", { name: "Sighting duplicate-b: 456" });
    await expect(first.getByRole("link", { name: "Open", exact: true })).toHaveAttribute("href", "https://example.com/jobs/123");
    await expect(second.getByRole("link", { name: "Open", exact: true })).toHaveAttribute("href", "https://other.example.com/jobs/456");
    await expect(second.getByRole("link", { name: "Application link" })).toHaveAttribute("href", "https://example.com/jobs/123");
    await expect(first.getByText("Last seen: 2026-01-02T00:00:00Z")).toBeVisible();
    await expect(second.getByText("Last seen: 2026-01-03T00:00:00Z")).toBeVisible();
    await expect(second.getByText("Manual check could not verify", { exact: false })).toBeVisible();
    await second.getByText("Verification history (1)").click();
    await expect(second.getByText("Review source", { exact: false }).last()).toBeVisible();
    await second.getByRole("combobox", { name: "Pull", exact: true }).selectOption("5");
    await second.getByRole("button", { name: "Save Pull" }).click();
    await expect(second.getByRole("button", { name: "Save Pull" })).toBeEnabled();
    await second.getByRole("button", { name: "Save", exact: true }).click();
    await expect(second.getByText("Status: saved", { exact: false })).toBeVisible();
    await expect(first.getByText("Status: dismissed", { exact: false })).toBeVisible();
    await page.reload();
    await page.getByRole("button", { name: "Saved", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Duplicate Test Engineer" })).toHaveCount(1);
    await expect(page.getByRole("region", { name: "Sighting duplicate-b: 456" }).getByRole("combobox", { name: "Pull", exact: true })).toHaveValue("5");
    const response = await page.request.get("/api/job-discovery");
    const payload = await response.json() as { opportunities: Array<{ sightings: Array<{ job: NormalizedJob }> }> };
    const grouped = payload.opportunities.find((item) => item.sightings.some(({ job }) => job.id === "duplicate-a:123"));
    expect(grouped?.sightings.map((item) => item.job.sourceId).sort()).toEqual(["duplicate-a", "duplicate-b"]);
  } finally {
    const pull = await page.request.patch("/api/job-discovery", { data: { id: "duplicate-b:456", pull: null, pull_reason: null } });
    expect(pull.ok()).toBe(true);
    const status = await page.request.patch("/api/job-discovery", { data: { id: "duplicate-b:456", status: "dismissed" } });
    expect(status.ok()).toBe(true);
  }
});
