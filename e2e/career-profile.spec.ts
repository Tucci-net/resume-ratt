import { expect, test } from "@playwright/test";

const PROFILE_ID = "synthetic-e2e-user";

test("uses an isolated synthetic profile instead of the development default", async ({ page }) => {
  await page.goto("/dashboard");
  await expect(page.getByRole("heading", { name: "Alex Morgan" })).toBeVisible();
  await expect(page.locator("body")).not.toContainText("Jordan Example");
  const response = await page.request.get(
    `/api/career-profiles/${PROFILE_ID}`,
  );
  if (process.env.RESUME_RATT_E2E_PRODUCTION === "true") {
    // Hosted builds must never serve profile files over the API.
    expect(response.status()).toBe(501);
    expect(await response.text()).not.toContain("Alex Morgan");
    for (const url of [
      `/api/career-profiles/${PROFILE_ID}?format=markdown`,
      `/api/search-strategies/${PROFILE_ID}`,
    ]) {
      const refused = await page.request.get(url);
      expect(refused.status()).toBe(501);
      expect(await refused.text()).not.toContain("Alex Morgan");
    }
    return;
  }
  expect(response.ok()).toBe(true);
  expect(await response.text()).toContain("Alex Morgan");
});

test("reviews, approves, and reloads edits to the synthetic career profile", async ({ page }) => {
  test.skip(
    process.env.RESUME_RATT_E2E_PRODUCTION === "true",
    "Career profile Markdown edits are available only in the development server.",
  );
  await page.goto("/dashboard");
  await expect(page.getByRole("heading", { name: "Alex Morgan" })).toBeVisible();
  await expect(
    page.getByText("Product Reliability Engineer", { exact: true }).first(),
  ).toBeVisible();
  await expect(page.getByText("Madison, Wisconsin 53703")).toBeVisible();
  await expect(page.getByText("Compensation rules")).toBeVisible();
  await expect(
    page.getByText("No source providers are configured for this profile."),
  ).toBeVisible();

  await page.getByRole("button", { name: "Edit profile" }).click();
  const identityField = page.getByLabel("Target career identity");
  await identityField.fill("Senior Systems Integration Engineer");
  await page
    .getByLabel("New suggested search term")
    .fill("Reliability Platform Engineer");
  await page.getByLabel("Suggestion source").selectOption("ai");
  await page.getByRole("button", { name: "Add pending" }).click();
  await expect(page.getByText("pending · ai")).toBeVisible();
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(page.getByText("approved · ai")).toBeVisible();

  await page.getByRole("button", { name: "Review & approve changes" }).click();
  const approvalDialog = page.getByRole("alertdialog", {
    name: "Approve profile changes?",
  });
  await expect(approvalDialog).toBeVisible();
  await approvalDialog.getByRole("button", { name: "Cancel" }).click();
  await expect(approvalDialog).toBeHidden();

  await page.getByRole("button", { name: "Review & approve changes" }).click();
  const saveResponse = page.waitForResponse(
    (response) =>
      response.url().includes(`/api/career-profiles/${PROFILE_ID}`) &&
      response.request().method() === "PATCH",
  );
  await page
    .getByRole("alertdialog", { name: "Approve profile changes?" })
    .getByRole("button", { name: "Approve & save" })
    .click();
  expect((await saveResponse).ok()).toBe(true);

  await expect(
    page.getByText("Senior Systems Integration Engineer", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("approved · ai")).toBeVisible();
  const savedProfileResponse = await page.request.get(
    `/api/career-profiles/${PROFILE_ID}`,
  );
  expect(savedProfileResponse.ok()).toBe(true);
  const savedProfile = (await savedProfileResponse.json()) as {
    profile: { targetIdentity: string; searchTerms: Array<{ status: string }> };
  };
  expect(savedProfile.profile.targetIdentity).toBe(
    "Senior Systems Integration Engineer",
  );
  expect(savedProfile.profile.searchTerms.some((term) => term.status === "approved"))
    .toBe(true);

  await page.reload();
  await expect(
    page.getByText("Senior Systems Integration Engineer", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Reliability Platform Engineer", { exact: true }).last(),
  ).toBeVisible();
  await expect(page.getByText("approved · ai")).toBeVisible();
});

test("safely previews currency edits and saves a valid currency without changing other profile fields", async ({ page }) => {
  test.skip(
    process.env.RESUME_RATT_E2E_PRODUCTION === "true",
    "Career profile Markdown edits are available only in the development server.",
  );
  const beforeResponse = await page.request.get(`/api/career-profiles/${PROFILE_ID}`);
  expect(beforeResponse.ok()).toBe(true);
  const before = (await beforeResponse.json()) as {
    profile: { compensation: Record<string, unknown> } & Record<string, unknown>;
  };

  await page.goto("/dashboard");
  await page.getByRole("button", { name: "Edit profile" }).click();
  await page.getByLabel("Minimum annual").fill("120000");
  const currency = page.getByLabel("Currency", { exact: true });
  const compensation = page.getByRole("heading", { name: "Compensation rules" }).locator("..");

  for (const value of ["U", "US", "$"]) {
    await currency.fill(value);
    await expect(currency).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByText("Enter a three-letter currency code, such as USD.")).toBeVisible();
    await expect(compensation).toContainText("120,000");
    await expect(compensation).not.toContainText("$120,000");
  }
  await page.getByRole("button", { name: "Review & approve changes" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Profile validation failed" })).toContainText("compensation.currency");
  await expect(page.getByRole("alertdialog", { name: "Approve profile changes?" })).toBeHidden();

  await currency.fill("ZZZ");
  await expect(page.getByText("This currency code is not recognized by this browser; verify it before saving.")).toBeVisible();
  await expect(compensation).toContainText("ZZZ");
  await currency.fill("");
  await expect(currency).toHaveValue("");
  await expect(compensation).toContainText("120,000");
  await expect(compensation).not.toContainText("$120,000");

  await currency.pressSequentially("USD");
  await expect(currency).toHaveValue("USD");
  await expect(compensation).toContainText("$120,000");
  await currency.press("Backspace");
  await expect(currency).toHaveValue("US");
  await expect(page.getByText("Enter a three-letter currency code, such as USD.")).toBeVisible();
  await currency.press("Backspace");
  await expect(currency).toHaveValue("U");
  await currency.press("Backspace");
  await expect(currency).toHaveValue("");
  await currency.pressSequentially("USD");

  await page.getByRole("button", { name: "Review & approve changes" }).click();
  const saveResponse = page.waitForResponse((response) =>
    response.url().includes(`/api/career-profiles/${PROFILE_ID}`) &&
    response.request().method() === "PATCH",
  );
  await page.getByRole("alertdialog", { name: "Approve profile changes?" })
    .getByRole("button", { name: "Approve & save" }).click();
  expect((await saveResponse).ok()).toBe(true);
  const savedResponse = await page.request.get(`/api/career-profiles/${PROFILE_ID}`);
  expect(savedResponse.ok()).toBe(true);
  const saved = (await savedResponse.json()) as { profile: typeof before.profile };
  expect(saved.profile).toEqual({
    ...before.profile,
    compensation: { ...before.profile.compensation, currency: "USD", minimumAnnual: 120000 },
  });
  await page.reload();
  await expect(compensation).toContainText("$120,000");
  await page.getByRole("button", { name: "Edit profile" }).click();
  await expect(currency).toHaveValue("USD");
});
