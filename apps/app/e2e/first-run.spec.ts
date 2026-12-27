import { join } from "node:path";

import { FIRST_RUN } from "./helpers";
import { claude, expect, type Page, test } from "./tailory";

/** Imports into an empty profile, on the first-run screen and in the dialog, on a fresh install. */

const RESUME = join(import.meta.dirname, "fixtures/short.json");
const ADA = { basics: { name: "Ada Quill", label: "Printer" } };

const name = (page: Page) => page.getByLabel("Name", { exact: true });
const importDialog = (page: Page) => page.getByRole("dialog", { name: "Import a resume" });
const toast = (page: Page) => page.locator(".toast:not([data-leaving])");
const nameNow = async () =>
  ((await claude.call("profile get")) as { profile: { basics?: { name?: string } } }).profile.basics
    ?.name;

/** Holds back what the open page loads to read a file, until the function this returns is called. */
const holdReader = async (page: Page) => {
  const { promise: released, resolve: release } = Promise.withResolvers<void>();
  await page.route("**/import-file-*.js", async (route) => {
    await released;
    await route.continue();
  });
  return release;
};

const openFirstRun = async (page: Page) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: FIRST_RUN })).toBeVisible();
};
const chooseFile = (page: Page) => page.locator('input[type="file"]').setInputFiles(RESUME);

/** The dialog has the file still, and asks what it asks of any profile that isn't empty. */
const expectAsked = async (page: Page) => {
  await expect(importDialog(page)).toContainText("Found in short.json");
  await expect(importDialog(page)).toContainText("Your profile isn’t empty any more.");
  // Not on the button, which may be held down.
  await expect(importDialog(page).locator(".import-found__note").last()).toBeFocused();
  await expect(
    importDialog(page).getByRole("button", { name: "Replace my profile" })
  ).toBeVisible();
};

test("a profile an agent sets up while the file is read is asked about", async ({ page }) => {
  await openFirstRun(page);
  const release = await holdReader(page);
  await chooseFile(page);
  await expect(page.locator(".import-reading")).toBeFocused();
  await claude.call("profile update", { replace: ADA });
  release();

  await expectAsked(page);
  expect(await nameNow()).toBe("Ada Quill");
  await importDialog(page).getByRole("button", { name: "Close" }).click();
  await expect(name(page)).toHaveValue("Ada Quill");
  await expect(page.getByRole("group", { name: "Changes to review" })).toBeVisible();
});

test("a profile typed by hand while the file is read is asked about", async ({ page }) => {
  await openFirstRun(page);
  const release = await holdReader(page);
  await chooseFile(page);
  await page.locator('.app-nav__link[href="/profile"]').click();
  await page.getByRole("button", { name: "Fill it in by hand" }).click();
  const saved = page.waitForResponse((response) => response.url().includes("saveProfileEdit"));
  await name(page).fill("Ada Quill");
  await saved;
  release();

  await expectAsked(page);
  expect(await nameNow()).toBe("Ada Quill");
  await importDialog(page).getByRole("button", { name: "Replace my profile" }).click();
  await expect(importDialog(page)).toBeHidden();
  await expect(toast(page)).toContainText("Replaced your profile with short.json");
  await expect(name(page)).not.toHaveValue("Ada Quill");
  expect(await nameNow()).toBe(await name(page).inputValue());
});

test("the dialog offers to import, and asks when the profile was filled in since", async ({
  page,
}) => {
  await page.goto("/profile");
  await page.getByRole("button", { name: "Import a resume" }).click();
  await importDialog(page).locator('input[type="file"]').setInputFiles(RESUME);
  const button = importDialog(page).getByRole("button", { name: "Import", exact: true });
  await expect(button).toBeFocused();
  await claude.call("profile update", { replace: ADA });
  await button.click();
  await expectAsked(page);
  expect(await nameNow()).toBe("Ada Quill");
});

test("importing into an empty profile says so, and Undo saves what was typed first", async ({
  page,
}) => {
  await openFirstRun(page);
  await chooseFile(page);
  await expect(toast(page)).toContainText("Imported short.json");
  await expect(page.locator("#pane-title")).toBeFocused();
  await name(page).fill("Ada Quill");
  await toast(page).getByRole("button", { name: "Undo" }).click();
  await expect.poll(nameNow).toBe("Ada Quill");
  await expect(toast(page)).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(name(page)).toHaveValue("Ada Quill");
  expect((await claude.call("profile get")).profile).not.toHaveProperty("work");

  // Nothing to replace from the dialog either.
  await name(page).fill("");
  await expect.poll(nameNow).toBeFalsy();
  await page.reload();
  await page.getByRole("button", { name: "Import a resume" }).click();
  await importDialog(page).locator('input[type="file"]').setInputFiles(RESUME);
  await importDialog(page).getByRole("button", { name: "Import", exact: true }).click();
  await expect(toast(page)).toContainText("Imported short.json");
});
