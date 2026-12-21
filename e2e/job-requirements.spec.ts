import { expect, test } from "@playwright/test";

const careerLibraryStorageKey = "resume-ratt:career-library";
const jobId = "sample:1";
const timestamp = "2026-01-02T00:00:00.000Z";

test("reviews job requirements and shows read-only Career Library evidence candidates", async ({ page }) => {
  test.skip(process.env.RESUME_RATT_E2E_PRODUCTION === "true", "Job requirements are development-only.");

  const suffix = Date.now().toString(36);
  const matched = `TypeScript service development ${suffix}`;
  const unknown = `Active clearance ${suffix}`;
  const careerLibrary = {
    version: 3,
    items: [{
      id: "library-typescript-requirements", type: "skill", canonicalText: "Built TypeScript services",
      canonicalRevisionId: "revision-typescript-requirements", tags: [], skills: ["TypeScript"], metrics: [],
      evidenceIds: ["evidence-typescript-requirements"], verificationStatus: "verified", createdAt: timestamp, updatedAt: timestamp,
    }],
    evidenceRecords: [{
      schemaVersion: 1, id: "evidence-typescript-requirements", sourceType: "document", label: "Synthetic service portfolio",
      verificationStatus: "verified", createdAt: timestamp, updatedAt: timestamp,
    }],
    artifactReferences: [],
  };
  const jobBefore = await (await page.request.get(`/api/job-discovery?jobId=${encodeURIComponent(jobId)}`)).json();

  await page.goto("/");
  await page.evaluate(({ key, value }) => localStorage.setItem(key, JSON.stringify(value)), {
    key: careerLibraryStorageKey, value: careerLibrary,
  });

  await page.goto(`/resume?jobId=${encodeURIComponent(jobId)}`);
  const panel = page.getByRole("region", { name: "Job requirements" });
  await expect(panel).toContainText("Nothing is treated as a requirement until you confirm it.");
  const libraryBefore = await page.evaluate((key) => localStorage.getItem(key), careerLibraryStorageKey);

  await panel.getByLabel("New requirement", { exact: true }).fill(matched);
  await panel.getByRole("button", { name: "Add requirement" }).click();
  const matchedItem = panel.getByRole("listitem").filter({ hasText: matched });
  await expect(matchedItem).toContainText("Career Library candidate with linked evidence");
  await expect(matchedItem).toContainText("revision-typescript-requirements");
  await expect(matchedItem).toContainText("evidence-typescript-requirements: Synthetic service portfolio · verified");
  await expect(matchedItem).toContainText("Added by you");

  await panel.getByLabel("New requirement", { exact: true }).fill(unknown);
  await panel.getByLabel("New requirement kind").selectOption("preferred");
  await panel.getByRole("button", { name: "Add requirement" }).click();
  const unknownItem = panel.getByRole("listitem").filter({ hasText: unknown });
  await expect(unknownItem).toContainText("(preferred)");
  await expect(unknownItem).toContainText("Unknown: no Career Library tag or skill overlaps this requirement");
  await expect(unknownItem).not.toContainText("%");

  await unknownItem.getByRole("button", { name: "Remove from requirements" }).click();
  await expect(panel.getByText(/Not treated as requirements \(\d+\)/)).toBeVisible();

  await page.reload();
  const reloaded = page.getByRole("region", { name: "Job requirements" });
  await expect(reloaded.getByRole("listitem").filter({ hasText: matched })).toContainText("Career Library candidate with linked evidence");
  await reloaded.getByText(/Not treated as requirements/).click();
  await expect(reloaded.locator("details")).toContainText(unknown);

  expect(await page.evaluate((key) => localStorage.getItem(key), careerLibraryStorageKey)).toBe(libraryBefore);
  const jobAfter = await (await page.request.get(`/api/job-discovery?jobId=${encodeURIComponent(jobId)}`)).json();
  expect(jobAfter).toEqual(jobBefore);
});
