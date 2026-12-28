import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { eraseAll, FIRST_RUN, fillProfile } from "./helpers";
import { expect, type Page, test } from "./test";

/**
 * Settings, and the screens a fresh install starts on. Every test starts from the state it needs,
 * because the projects share one database.
 */

const CLI = join(import.meta.dirname, "../dist/cli.js");
const RESUME = join(import.meta.dirname, "fixtures/short.json");

const byHand = (page: Page) => page.getByRole("button", { name: "Fill it in by hand" });
const nameField = (page: Page) => page.getByLabel("Name", { exact: true });
const filePicker = (page: Page) => page.locator('input[type="file"]');
const copyFolder = (page: Page) => page.getByRole("button", { name: "Copy the folder path" });
const heading = (page: Page, name: string) => page.getByRole("heading", { level: 1, name });

/** Presses Enter on the focused file picker and gives it the resume. */
const choose = async (page: Page) => {
  const chooser = page.waitForEvent("filechooser");
  await page.keyboard.press("Enter");
  await (await chooser).setFiles(RESUME);
};

test("Settings is one page, with what can't be undone last and apart", async ({ page }) => {
  await eraseAll(page);
  await page.goto("/settings");
  await expect(page.locator("main").getByRole("heading")).toHaveText([
    "Settings",
    "General",
    "Data",
  ]);
  await expect(page.getByRole("navigation", { name: "Settings" })).toHaveCount(0);
  await expect(page.locator(".settings-row__name")).toHaveText([
    "Theme",
    "Version",
    "Stored on this computer",
    "Export everything",
    "Restore from an export",
    "Erase all data",
  ]);
  await expect(page.locator(".settings-rows").last().locator(".settings-row__name")).toHaveText([
    "Erase all data",
  ]);
});

for (const path of ["/settings/general", "/settings/agents", "/settings/data"]) {
  test(`${path} leads to Settings, and Back leaves it`, async ({ page }) => {
    await fillProfile(page, "Old Address");
    await page.goto(path);
    await expect(page).toHaveURL(/\/settings$/);
    await expect(heading(page, "Settings")).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(/\/profile$/);
  });
}

test("a page still open that goes to an old address gets to Settings", async ({ page }) => {
  await fillProfile(page, "Open Page");
  // A link as an earlier build drew it, which the app takes over like any other.
  await page.evaluate(() => {
    const link = document.createElement("a");
    link.href = "/settings/agents";
    link.textContent = "An old link";
    document.querySelector("main")?.prepend(link);
  });
  await page.getByRole("link", { name: "An old link" }).click();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(heading(page, "Settings")).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/profile$/);
  await expect(nameField(page)).toHaveValue("Open Page");
});

test("Settings shows the version that is running, in full", async ({ page }) => {
  const { stdout } = await promisify(execFile)(process.execPath, [CLI, "--version"]);
  await page.goto("/settings");
  await expect(page.locator(".settings-row", { hasText: "Version" })).toContainText(stdout.trim());
});

test("the data folder is copied by a button that keeps its width", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/settings");
  const box = page.locator(".copyable");
  const folder = (await box.locator("code").textContent()) ?? "";
  expect(folder).toContain("tailory");
  const button = copyFolder(page);
  const width = (await button.boundingBox())?.width;
  await button.click();
  await expect(button.getByText("Copied")).toBeVisible();
  await expect(box.getByRole("status")).toHaveText("Copied");
  expect((await button.boundingBox())?.width).toBe(width);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(folder);
  await expect(button.getByText("Copy", { exact: true })).toBeVisible();
});

test("where the clipboard is refused, the folder is selected and the box says so", async ({
  page,
}) => {
  await page.addInitScript(() => {
    navigator.clipboard.writeText = () => Promise.reject(new Error("refused"));
  });
  await page.goto("/settings");
  await copyFolder(page).click();
  await expect(page.locator(".copyable").getByRole("alert")).toContainText("Couldn’t copy");
  const folder = await page.locator(".copyable code").textContent();
  expect(await page.evaluate(() => window.getSelection()?.toString())).toBe(folder);
});

test("the theme switches at once and stays after a reload", async ({ page }) => {
  await page.goto("/settings");
  const html = page.locator("html");
  const theme = page.getByRole("radiogroup", { name: "Theme" });
  await expect(theme.getByLabel("System")).toBeChecked();

  // The browser bar follows a pinned theme, whichever scheme the system prefers.
  const barColors = page.locator('meta[name="theme-color"]');
  await theme.getByText("Dark").click();
  await expect(html).toHaveAttribute("data-theme", "dark");
  await expect(barColors.first()).toHaveAttribute("content", "#141518");
  await expect(barColors.last()).toHaveAttribute("content", "#141518");
  const dark = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await page.reload();
  await expect(html).toHaveAttribute("data-theme", "dark");
  await expect(theme.getByLabel("Dark")).toBeChecked();
  await expect(barColors.first()).toHaveAttribute("content", "#141518");

  await theme.getByText("Light").click();
  await expect(html).toHaveAttribute("data-theme", "light");
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).not.toBe(dark);

  await theme.getByText("System").click();
  await expect(html).not.toHaveAttribute("data-theme");
  await expect(barColors.first()).toHaveAttribute("content", "#f4f3ef");
  await expect(barColors.last()).toHaveAttribute("content", "#141518");
  await page.reload();
  await expect(html).not.toHaveAttribute("data-theme");
});

test("Export everything downloads one JSON file", async ({ page }, testInfo) => {
  await fillProfile(page, "Export Check");
  await page.goto("/settings");
  await expect(page.getByText("Stored on this computer")).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^tailory-export-\d{4}-\d{2}-\d{2}\.json$/);
  // CI connects to a remote browser, where a download has no path().
  const saved = testInfo.outputPath(file.suggestedFilename());
  await file.saveAs(saved);
  const data = JSON.parse(await readFile(saved, "utf8"));
  expect(JSON.stringify(data)).toContain("Export Check");
});

test("erasing needs the word typed, and Cancel keeps everything", async ({ page }) => {
  await fillProfile(page, "Erase Check");
  await page.goto("/settings");
  await page.getByRole("button", { name: "Erase all data…" }).click();
  const dialog = page.getByRole("dialog", { name: "Erase all data?" });
  const confirm = dialog.getByRole("button", { name: "Erase all data" });
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel("Type erase to confirm").fill("eras");
  await expect(confirm).toBeDisabled();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();

  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: "Applications" })).toBeVisible();

  await eraseAll(page);
  await page.goto("/profile");
  await expect(page.getByRole("heading", { level: 1, name: "Start your profile" })).toBeVisible();
});

test("first run shows only on an empty install", async ({ page }) => {
  await eraseAll(page);
  const welcome = heading(page, FIRST_RUN);
  await expect(page.getByRole("button", { name: "New application" })).toHaveCount(0);
  await page.reload();
  await expect(welcome).toBeVisible();

  // Once the profile has something in it, home is the board again.
  await fillProfile(page, "First Run Check");
  await page.goto("/");
  await expect(heading(page, "Applications")).toBeVisible();
  await expect(welcome).toHaveCount(0);
});

test("nothing in the app says how to set up an agent, and an empty board asks for a job", async ({
  page,
}) => {
  const body = page.locator("body");
  const silent = () => expect(body).not.toContainText(/agent|tailory guide/i);
  await eraseAll(page);
  await silent();
  await page.goto("/profile");
  await expect(heading(page, "Start your profile")).toBeVisible();
  await silent();
  await page.goto("/settings");
  await expect(page.locator(".copyable")).toBeVisible();
  await silent();

  await fillProfile(page, "Silent Check");
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "No applications yet" })).toBeVisible();
  await silent();
  await expect(page.locator("main").getByRole("link")).toHaveCount(0);
  // The one main button, with its words, on a phone too.
  const ask = page.getByRole("button", { name: "New application" });
  await expect(ask).toHaveCount(1);
  await expect(ask.getByText("New application")).toBeVisible();
  await ask.click();
  await expect(page.getByRole("dialog", { name: "New application" })).toBeVisible();
});

test("first run starts on the file picker, and a keyboard imports from there", async ({ page }) => {
  await eraseAll(page);
  await expect(filePicker(page)).toBeFocused();
  await expect(page.locator("main .button--primary").filter({ visible: true })).toHaveText([
    "Choose a file",
  ]);
  await choose(page);
  await expect(page).toHaveURL(/\/profile$/);
  await expect(page.locator("#pane-title")).toBeFocused();
});

test("first run's second choice is by hand, which starts on the name", async ({ page }) => {
  await eraseAll(page);
  await expect(filePicker(page)).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(byHand(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/profile$/);
  await expect(nameField(page)).toBeFocused();
});

test("an empty profile starts on import, then by hand, which starts on the name", async ({
  page,
}) => {
  await eraseAll(page);
  await page.goto("/profile");
  await expect(page.getByRole("button", { name: "Import a resume" })).toBeFocused();
  await expect(page.locator("main .button--primary").filter({ visible: true })).toHaveText([
    "Import a resume",
  ]);
  await page.keyboard.press("Tab");
  await expect(byHand(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(nameField(page)).toBeFocused();
});

test("a keyboard imports into an empty profile, and lands on its first section", async ({
  page,
}) => {
  await eraseAll(page);
  await page.goto("/profile");
  await expect(page.getByRole("button", { name: "Import a resume" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(filePicker(page)).toBeFocused();
  await choose(page);
  const dialog = page.getByRole("dialog", { name: "Import a resume" });
  await expect(dialog.getByRole("button", { name: "Import", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  await expect(page.locator("#pane-title")).toBeFocused();
});

test("a file chosen on first run is imported straight away, and Undo takes it out", async ({
  page,
}) => {
  await eraseAll(page);
  await page.locator('input[type="file"]').setInputFiles({
    name: "photo.png",
    mimeType: "image/png",
    buffer: Buffer.from("not a resume"),
  });
  await expect(page.locator(".first-run").getByRole("alert")).toContainText("photo.png");

  await page.locator('input[type="file"]').setInputFiles(RESUME);
  await expect(page).toHaveURL(/\/profile$/);
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue(/\w/);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.locator(".toast").getByRole("button", { name: "Undo" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Start your profile" })).toBeVisible();
});

test("a file dropped on first run is imported straight away", async ({ page }) => {
  await eraseAll(page);
  const data = await page.evaluateHandle(
    (text) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([text], "short.json", { type: "application/json" }));
      return transfer;
    },
    await readFile(RESUME, "utf8")
  );
  await page.locator(".import-drop").dispatchEvent("drop", { dataTransfer: data });
  await expect(page).toHaveURL(/\/profile$/);
  await expect(page.locator(".toast")).toContainText("Imported short.json");

  await page.reload();
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue(/\w/);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});
