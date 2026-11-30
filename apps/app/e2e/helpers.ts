import { expect, type Page } from "@playwright/test";

/** Leaves the first-run screen: types a name into the profile and waits until it has saved. */
export async function fillProfile(page: Page, name: string) {
  await page.goto("/profile");
  // An empty profile starts on "Start your profile".
  const byHand = page.getByRole("button", { name: "Fill it in by hand" });
  const nameField = page.getByLabel("Name", { exact: true }).first();
  await expect(byHand.or(nameField)).toBeVisible();
  if (await byHand.isVisible()) await byHand.click();
  const saved = page.waitForResponse((response) => response.url().includes("saveProfileEdit"), {
    timeout: 10_000,
  });
  await nameField.fill(name);
  expect((await saved).ok()).toBe(true);
}

export const FIRST_RUN = "Let’s get your resume in";
