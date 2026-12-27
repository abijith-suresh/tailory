import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { eraseAll, FIRST_RUN, fillProfile } from "./helpers";
import { expect, type Page, test } from "./test";

/**
 * Settings: General, Agents and Data, and the first-run screen. Every test starts from the state
 * it needs, because the projects share one database.
 */

const CLI = join(import.meta.dirname, "../dist/cli.js");
const RESUME = join(import.meta.dirname, "fixtures/short.json");

const settingsNav = (page: Page) => page.getByRole("navigation", { name: "Settings" });

test("Settings has General, Agents and Data", async ({ page }) => {
  await page.goto("/settings");
  await expect(page.getByRole("heading", { level: 2, name: "General" })).toBeVisible();
  await expect(settingsNav(page).getByRole("link")).toHaveText(["General", "Agents", "Data"]);
});

test("General shows the version that is running, in full", async ({ page }) => {
  const { stdout } = await promisify(execFile)(process.execPath, [CLI, "--version"]);
  await page.goto("/settings/general");
  await expect(page.locator(".settings-row", { hasText: "Version" })).toContainText(stdout.trim());
});

test("the theme switches at once and stays after a reload", async ({ page }) => {
  await page.goto("/settings/general");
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

test("tells you what to say to your agent", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/settings/agents");
  await page.getByRole("button", { name: "Copy: Message for your agent" }).click();
  const message = await page.evaluate(() => navigator.clipboard.readText());
  expect(message).toContain("run `tailory guide`");
});

test("Export everything downloads one JSON file", async ({ page }, testInfo) => {
  await fillProfile(page, "Export Check");
  await page.goto("/settings/data");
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
  await page.goto("/settings/data");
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

test("first run shows only on an empty install, with the agent message and import", async ({
  page,
}) => {
  await eraseAll(page);
  const welcome = page.getByRole("heading", { level: 1, name: FIRST_RUN });
  await expect(page.getByRole("heading", { name: "Ask your agent" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Import a resume" })).toBeVisible();
  await expect(page.getByRole("button", { name: "New application" })).toHaveCount(0);

  // Any agent on this computer takes the same message, so there is no client to pick.
  await expect(page.getByRole("button", { name: "Copy: Message for your agent" })).toBeVisible();

  await page.reload();
  await expect(welcome).toBeVisible();

  // Once the profile has something in it, home is the board again.
  await fillProfile(page, "First Run Check");
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: "Applications" })).toBeVisible();
  await expect(welcome).toHaveCount(0);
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
