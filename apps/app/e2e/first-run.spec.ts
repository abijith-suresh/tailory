import { join } from "node:path";
import { PROFILE } from "./agent";
import { FIRST_RUN, openImport } from "./helpers";
import { bar, popover, review, undoAll } from "./review";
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

test("the empty screens have headings of the size of the others", async ({ page }) => {
  const size = () =>
    page.getByRole("heading", { level: 1 }).evaluate((title) => getComputedStyle(title).fontSize);
  await openFirstRun(page);
  const first = await size();
  await page.goto("/profile");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Start your profile");
  const start = await size();
  await page.goto("/settings");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Settings");
  expect([first, start]).toEqual([await size(), await size()]);
});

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
  await expect(bar(page)).toBeAttached();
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

test("a profile an agent emptied is not a fresh install", async ({ page }) => {
  await openFirstRun(page);
  await chooseFile(page);
  await expect(toast(page)).toContainText("Imported short.json");
  const before = await nameNow();
  const { basics, ...sections } = (await claude.call("profile get")).profile as {
    basics: Record<string, unknown>;
  } & Record<string, { id: string }[]>;
  const blank = Object.fromEntries(
    Object.entries(basics).map(([key, value]) => [key, typeof value === "string" ? "" : undefined])
  );
  await claude.call("profile update", {
    basics: { ...blank, profiles: [] },
    remove: Object.values(sections)
      .flat()
      .flatMap(({ id }) => id ?? []),
  });

  await page.goto("/");
  await page.getByRole("link", { name: "Review your profile" }).click();
  await expect(bar(page)).toBeAttached();
  await openImport(page);
  await importDialog(page).locator('input[type="file"]').setInputFiles(RESUME);
  await expect(
    importDialog(page).getByRole("button", { name: "Replace my profile" })
  ).toBeVisible();
  await importDialog(page).getByRole("button", { name: "Close" }).click();

  await undoAll(page);
  await expect.poll(nameNow).toBe(before);
});

test("an agent's first setup is reviewed a section at a time, each to look into", async ({
  page,
}) => {
  await claude.call("profile update", { replace: PROFILE });
  await page.goto("/profile");
  await review(page);
  // The basics, the summary and six sections, whatever is in them. None of it is news.
  const count = bar(page).locator(".stage-bar__count");
  await expect(count).toHaveText("1 of 8");
  await expect(bar(page)).not.toContainText("new fact");
  const changes = popover(page).getByRole("listitem");
  await expect(changes.first()).toContainText("Added the name");

  await bar(page).getByRole("button", { name: "Next change" }).click();
  await bar(page).getByRole("button", { name: "Next change" }).click();
  await expect(changes).toHaveCount(PROFILE.work.length);
  await changes
    .filter({ hasText: "Northbeam Labs" })
    .getByRole("button", { name: "Undo", exact: true })
    .click();
  await expect(changes).toHaveCount(PROFILE.work.length - 1);
  await popover(page).getByRole("button", { name: "Keep all 3" }).click();
  await expect(count).toHaveText("3 of 7");
  const { profile } = (await claude.call("profile get")) as { profile: { work: unknown[] } };
  expect(profile.work).toHaveLength(3);
});
