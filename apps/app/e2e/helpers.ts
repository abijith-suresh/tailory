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

/** Erases everything through Settings › Data, the way a person would. */
export async function eraseAll(page: Page) {
  await page.goto("/settings/data");
  await page.getByRole("button", { name: "Erase all data…" }).click();
  const dialog = page.getByRole("dialog", { name: "Erase all data?" });
  await dialog.getByLabel("Type erase to confirm").fill("erase");
  await dialog.getByRole("button", { name: "Erase all data" }).click();
  await page.waitForURL((url) => url.pathname === "/");
  await expect(page.getByRole("heading", { level: 1, name: FIRST_RUN })).toBeVisible();
}

/** Holds the page's saves back until the function this returns is called. */
export const holdSaves = async (page: Page, name = "changeApplication") => {
  const { promise: released, resolve: release } = Promise.withResolvers<void>();
  await page.route(`**/*${name}*`, async (route) => {
    await released;
    await route.continue();
  });
  return release;
};
