import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { connectAgent, ensureProfile } from "./agent";
import { expect, type Page, test } from "./test";

/**
 * The profile in the section editor: import, sections, rows that open in place, Add with the
 * entry landing in date order, Remove with Undo, the live preview, saving and conflicts. Every
 * test starts from the same imported profile.
 */

const fixture = (name: string) => join(import.meta.dirname, "fixtures", name);
const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 720;

const rows = (page: Page) => page.locator(".entry-row__title");
const sidebar = (page: Page) => page.getByRole("navigation", { name: "Profile sections" });

async function importFile(page: Page, name: string) {
  await page.getByRole("button", { name: "Import a resume" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Import a resume" });
  await dialog.locator('input[type="file"]').setInputFiles(fixture(name));
  await expect(dialog.getByText(`Found in ${name}`)).toBeVisible();
  await dialog.getByRole("button", { name: "Replace my profile" }).click();
  await expect(dialog).toBeHidden();
}

/** Opens a section from the sidebar, or the chips on a phone. */
async function openSection(page: Page, name: string) {
  await sidebar(page)
    .getByRole("link", { name: new RegExp(`^${name}`) })
    .click();
  await expect(page.locator(".pane-head__title")).toHaveText(name);
}

/**
 * Whether the start of the section being edited shows in the preview. Close up fades everything
 * but that section, so its start is the top of the first stretch on the pages that isn't faded.
 */
const sectionStartInView = (page: Page) =>
  page.locator(".preview__scroll").evaluate((scroller) => {
    const view = scroller.getBoundingClientRect();
    for (const frame of scroller.querySelectorAll(".preview__page")) {
      const veils = [...frame.querySelectorAll(".preview__veil")]
        .map((veil) => veil.getBoundingClientRect())
        .sort((a, b) => a.top - b.top);
      const box = frame.getBoundingClientRect();
      let top = box.top;
      for (const veil of veils) {
        if (veil.top - top > 1) break;
        top = Math.max(top, veil.bottom);
      }
      if (box.bottom - top > 1) return top >= view.top && top < view.bottom;
    }
    return false;
  });

/** Waits for the autosave to reach the server. */
const saved = (page: Page) =>
  page.waitForResponse((response) => response.url().includes("saveProfileEdit"));

test.beforeAll(async ({ baseURL }) => ensureProfile(await connectAgent(baseURL as string)));

test.beforeEach(async ({ page }) => {
  await page.goto("/profile");
  await importFile(page, "maya.json");
  await page.locator(".toast").getByRole("button", { name: "Dismiss" }).click();
});

test("import shows what it found, replaces the profile, and Undo puts it back", async ({
  page,
}) => {
  await importFile(page, "short.json");
  const toast = page.locator(".toast");
  await expect(toast).toContainText("Replaced your profile with short.json");
  await openSection(page, "Experience");
  await expect(rows(page)).toHaveText(["Data analyst"]);

  await toast.getByRole("button", { name: "Undo" }).click();
  await expect(rows(page)).toHaveCount(4);
  await expect(rows(page).first()).toHaveText("Senior frontend engineer");
});

test("sections list every part, with a count where there is something, and the preview follows the selection", async ({
  page,
}) => {
  test.skip(isPhone(page), "The preview is beside the editor on wide screens");
  await expect(sidebar(page).getByRole("link")).toHaveText([
    "Basics",
    "Summary",
    "Experience4",
    "Projects3",
    "Education2",
    "Volunteering1",
    "Awards1",
    "Certifications",
    "Skills3",
    "Languages3",
  ]);
  await expect(page.locator(".preview__page canvas")).not.toHaveCount(0);

  // Education and Work are far apart on the page, so each one's start is out of view until the
  // preview moves to it.
  await openSection(page, "Education");
  await expect(page).toHaveURL(/sec=education/);
  await expect.poll(() => sectionStartInView(page)).toBe(true);

  await openSection(page, "Experience");
  await expect.poll(() => sectionStartInView(page)).toBe(true);

  // Opening an entry tints it on the page; closing it takes the tint away.
  await expect(page.locator(".preview__mark")).toHaveCount(0);
  await page.getByRole("button", { name: /Frontend engineer Fernway/ }).click();
  await expect(page.locator(".preview__mark")).toHaveCount(1);
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.locator(".preview__mark")).toHaveCount(0);

  // Close up runs the text across the pane and fades the rest; Whole page shows it all, smaller.
  const pageWidth = () =>
    page
      .locator(".preview__page")
      .first()
      .evaluate((el) => el.clientWidth);
  await expect(page.locator(".preview__veil")).not.toHaveCount(0);
  const close = await pageWidth();
  await page.getByRole("button", { name: "Whole page" }).click();
  await expect(page.locator(".preview__veil")).toHaveCount(0);
  expect(await pageWidth()).toBeLessThan(close * 0.9);

  // A reload lands on the same section.
  await page.reload();
  await expect(page.locator(".pane-head__title")).toHaveText("Experience");
});

test("keeps the spaces typed in every text field of an entry, across a save", async ({ page }) => {
  test.setTimeout(60_000);
  await openSection(page, "Experience");
  await page.getByRole("button", { name: /Frontend engineer Fernway/ }).click();
  await page.locator(".entry-row__body summary").click();
  const typed = page.locator(".entry-form__grid").getByRole("textbox", {
    name: /^(Role|Company|Location|About the company|Summary)$/,
  });
  await expect(typed).toHaveCount(5);
  for (const field of await typed.all()) {
    await field.fill("");
    // Key by key, as a person types: fill() puts the whole text in at once.
    const save = saved(page);
    await field.pressSequentially("Lead ");
    await save;
    await field.pressSequentially("web engineer");
    await expect(field).toHaveValue("Lead web engineer");
  }
  await saved(page);
  await page.reload();
  await expect(rows(page).filter({ hasText: "Lead web engineer" })).toHaveCount(1);
});

test("Add asks for what's missing, then the entry lands in date order", async ({ page }) => {
  await openSection(page, "Experience");
  await page.getByRole("button", { name: "Add role" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Add role" });
  await dialog.getByRole("button", { name: "Add role" }).click();
  await expect(dialog.getByText("Role is needed")).toBeVisible();

  await dialog.getByLabel("Role", { exact: true }).fill("Frontend lead");
  await dialog.getByLabel("Company", { exact: true }).fill("Harbour Labs");
  await dialog.getByRole("button", { name: "Add role" }).click();
  await expect(dialog.getByText("Start is needed")).toBeVisible();

  // Start: January 2020, picked from the month picker.
  await dialog.getByRole("button", { name: /^Start/ }).click();
  const panel = page.getByRole("dialog", { name: "Start: pick a month" });
  await expect(panel).toBeVisible();
  const year = Number(await panel.locator(".month-panel__year").textContent());
  for (let at = year; at > 2020; at--)
    await panel.getByRole("button", { name: "Previous year" }).click();
  await panel.getByRole("button", { name: "January 2020" }).click();
  await expect(dialog.getByRole("button", { name: /^Start/ })).toContainText("Jan 2020");

  await dialog.getByRole("button", { name: /^End/ }).click();
  const end = page.getByRole("dialog", { name: "End: pick a month" });
  const endYear = Number(await end.locator(".month-panel__year").textContent());
  for (let at = endYear; at > 2021; at--)
    await end.getByRole("button", { name: "Previous year" }).click();
  await end.getByRole("button", { name: "March 2021" }).click();

  await dialog.getByRole("button", { name: "Add role" }).click();
  await expect(dialog).toBeHidden();
  // Newest first by end date: Now, Feb 2022, then Mar 2021.
  await expect(rows(page)).toHaveText([
    "Senior frontend engineer",
    "Frontend engineer",
    "Frontend lead",
    "Web developer",
    "Software engineering intern",
  ]);
  await expect(page.locator(".entry-row").nth(2)).toHaveClass(/motion-landed/);
  await expect(sidebar(page).getByRole("link", { name: /^Experience/ })).toContainText("5");
});

test("a row opens in place to edit, and Remove has Undo", async ({ page }) => {
  await openSection(page, "Experience");
  await page.getByRole("button", { name: /Web developer/ }).click();
  const role = page.locator(".entry-row--open").getByLabel("Role", { exact: true });
  const save = saved(page);
  await role.fill("Web engineer");
  await save;
  await expect(rows(page).nth(2)).toHaveText("Web engineer");

  await page
    .locator(".entry-row--open")
    .getByRole("button", { name: "Remove", exact: true })
    .click();
  await expect(rows(page)).toHaveCount(3);
  // Focus moves to the next row, the one under the deleted entry.
  await expect(page.locator(".entry-row__button").nth(2)).toBeFocused();
  const toast = page.locator(".toast");
  await expect(toast).toContainText("Removed Web engineer");
  await toast.getByRole("button", { name: "Undo" }).click();
  await expect(rows(page)).toHaveCount(4);

  // Saved: a reload shows the edit.
  await saved(page);
  await page.reload();
  await expect(rows(page).nth(2)).toHaveText("Web engineer");
});

test("removing a link or a line has Undo, which puts it back where it was", async ({ page }) => {
  // The third link is a site of her own, which the Website field holds.
  const links = page.locator(".basics-links__field input");
  await expect(links).toHaveCount(2);
  await page.getByRole("button", { name: "Remove GitHub" }).click();
  await expect(links).toHaveCount(1);
  // The import's toast may still be on its way out.
  const toast = page.locator(".toast:not([data-leaving])");
  await expect(toast).toContainText("Removed the GitHub link");
  await toast.getByRole("button", { name: "Undo" }).click();
  await expect(links).toHaveCount(2);
  await expect(links.first()).toHaveValue("https://github.com/mayafernandes");
  await expect(page.locator(".basics-links__field .link-input__site").first()).toHaveText("GitHub");

  await openSection(page, "Experience");
  await page.getByRole("button", { name: /Web developer/ }).click();
  const lines = page.locator(".entry-row--open .entry-lines__text");
  await expect(lines).toHaveCount(6);
  const second = await lines.nth(1).inputValue();
  await page.getByRole("button", { name: "Remove bullet 2" }).click();
  await expect(lines).toHaveCount(5);
  await expect(toast).toContainText("Removed bullet 2");
  const save = saved(page);
  await toast.getByRole("button", { name: "Undo" }).click();
  await expect(lines).toHaveCount(6);
  await expect(lines.nth(1)).toHaveValue(second);
  await expect(lines.nth(1)).toBeFocused();

  // Saved: a reload shows the line back in its place.
  await save;
  await page.reload();
  await page.getByRole("button", { name: /Web developer/ }).click();
  await expect(lines.nth(1)).toHaveValue(second);
});

test("Basics checks an email or web address when you leave the field", async ({ page }) => {
  const email = page.getByLabel("Email", { exact: true });
  const problem = page.getByText("Enter an email address, like you@example.com");
  await email.fill("maya");
  await expect(problem).toHaveCount(0);
  await email.press("Tab");
  await expect(problem).toBeVisible();
  await expect(email).toHaveAttribute("aria-invalid", "true");
  await expect(page.locator("label", { hasText: /^Email$/ })).toBeVisible();

  // Typing takes the error away once the address is right.
  await email.fill("maya@example.com");
  await expect(problem).toHaveCount(0);
  await expect(email).not.toHaveAttribute("aria-invalid", "true");

  const website = page.getByLabel("Website", { exact: true });
  await website.fill("my site");
  await website.press("Tab");
  await expect(page.getByText("Enter a web address, like github.com/you")).toBeVisible();
});

test("a link that isn't a web address leaves the stored one", async ({ page }) => {
  const website = page.getByLabel("Website", { exact: true });
  const problem = page.getByText("Enter a web address, like github.com/you");
  let save = saved(page);
  await website.fill("müller.de?x=1");
  await website.press("Tab");
  await save;
  await expect(problem).toHaveCount(0);

  save = saved(page);
  await website.fill("mailto:maya@example.com");
  await website.press("Tab");
  await save;
  await expect(problem).toBeVisible();
  await page.reload();
  await expect(website).toHaveValue("https://müller.de/?x=1");

  await openSection(page, "Projects");
  await page.locator(".entry-row__button").first().click();
  const link = page.locator(".entry-row--open").getByLabel("Link", { exact: true });
  const before = await link.inputValue();
  save = saved(page);
  await link.fill("my site");
  await save;
  await page.getByRole("button", { name: "Done" }).press("Enter");
  await expect(problem).toBeVisible();
  await expect(link).toBeFocused();
  await page.reload();
  await page.locator(".entry-row__button").first().click();
  await expect(link).toHaveValue(before);
});

test("the profile's section order can change", async ({ page }) => {
  await openSection(page, "Projects");
  const save = saved(page);
  await page.getByRole("button", { name: "Move Projects up the page" }).click();
  await save;
  const links = sidebar(page).getByRole("link");
  await expect(links.nth(2)).toHaveText(/^Projects/);
  await expect(links.nth(3)).toHaveText(/^Experience/);
  await page.reload();
  await expect(sidebar(page).getByRole("link").nth(2)).toHaveText(/^Projects/);

  // An import keeps the profile's order, so put it back for the tests after this one.
  const back = saved(page);
  await page.getByRole("button", { name: "Move Projects down the page" }).click();
  await back;
  await expect(sidebar(page).getByRole("link").nth(2)).toHaveText(/^Experience/);
});

test("saving says nothing when it works and is loud when it fails", async ({
  page,
  pageErrors,
}) => {
  await page.route("**/saveProfileEdit*", (route) => route.abort());
  await page.getByLabel("Headline").fill("Offline engineer");
  const toast = page.locator(".toast--error");
  await expect(toast).toContainText("Couldn’t save");
  expect(pageErrors.splice(0)).toEqual(["Failed to load resource: net::ERR_FAILED"]);
  await page.unroute("**/saveProfileEdit*");
  const save = saved(page);
  await toast.getByRole("button", { name: "Try again" }).click();
  await save;
  await expect(toast).toHaveCount(0);
  await expect(page.getByText(/saved/i)).toHaveCount(0);
});

test("on a phone the preview opens full screen from a button with the page count", async ({
  page,
}) => {
  test.skip(!isPhone(page), "Phones only");
  const button = page.locator(".section-editor__fab");
  await expect(button).toHaveText(/Preview · \d pages?/);
  const preview = page.locator(".section-editor__preview");
  await expect(preview).not.toBeInViewport();
  await button.click();
  await expect(preview).toBeInViewport({ ratio: 0.95 });
  await expect(page.getByRole("button", { name: "Close preview" })).toBeFocused();
  await page.getByRole("button", { name: "Close preview" }).click();
  await expect(preview).not.toBeInViewport();
  await expect(button).toBeFocused();
});

/** Opens the preview drawer and checks it is a modal dialog that keeps the keyboard inside. */
async function checkDrawer(page: Page) {
  const button = page.locator(".section-editor__fab");
  // Closed, the drawer is off screen and out of the accessibility tree.
  await expect(page.locator(".section-editor__preview")).toBeAttached();
  await button.click();
  const drawer = page.getByRole("dialog", { name: "Preview" });
  await expect(drawer).toHaveAttribute("aria-modal", "true");
  for (const behind of [".app-header", ".section-editor__side", ".section-editor__main"]) {
    await expect(page.locator(behind)).toHaveAttribute("inert", "");
  }
  // Tab and Shift+Tab go round inside it.
  for (const key of ["Tab", "Tab", "Tab", "Shift+Tab", "Shift+Tab", "Shift+Tab", "Shift+Tab"]) {
    await page.keyboard.press(key);
    expect(await drawer.evaluate((element) => element.contains(document.activeElement))).toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Preview" })).toHaveCount(0);
  await expect(page.locator("[inert]")).toHaveCount(0);
  await expect(button).toBeFocused();
}

test("on a phone the open preview is a modal dialog, and Escape closes it", async ({ page }) => {
  test.skip(!isPhone(page), "Phones only");
  await checkDrawer(page);
});

test("on a tablet the preview is a drawer, a modal dialog while open", async ({ page }) => {
  test.skip(isPhone(page), "The tablet width is set from a desktop project");
  await expect(page.getByRole("region", { name: "Preview" })).toBeVisible();
  await page.setViewportSize({ width: 800, height: 900 });
  await checkDrawer(page);
});

test("leaving and coming back leaves nothing behind", async ({ page }) => {
  await openSection(page, "Experience");
  await page.getByRole("button", { name: /Frontend engineer Fernway/ }).click();
  await page
    .getByRole("button", { name: /^Start/ })
    .first()
    .click();
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Settings" })
    .click();
  await expect(page.locator("main#main h1")).toHaveText("Settings");
  const leftovers = () =>
    page.evaluate(() => ({
      dialogs: document.querySelectorAll("dialog[open]").length,
      popovers: document.querySelectorAll(":popover-open").length,
      editor: document.querySelectorAll(".section-editor, .preview__mark").length,
    }));
  expect(await leftovers()).toEqual({ dialogs: 0, popovers: 0, editor: 0 });

  await page.goBack();
  await expect(page.locator(".pane-head__title")).toHaveText("Experience");
  await expect(page.locator(".entry-row--open")).toHaveCount(0);
  expect((await leftovers()).popovers).toBe(0);
});

test("an imported street, postcode and skill level survive a save and an export", async ({
  page,
}, testInfo) => {
  const location = { address: "12 Harbour Row", postalCode: "BS1 5TY", city: "Bristol" };
  const resume = {
    basics: { name: "Sam Okafor", location },
    skills: [{ name: "Tools", level: "Expert", keywords: ["SQL"] }],
  };
  await page.getByRole("button", { name: "Import a resume" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Import a resume" });
  await dialog.locator('input[type="file"]').setInputFiles({
    name: "sam.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(resume)),
  });
  await dialog.getByRole("button", { name: "Replace my profile" }).click();
  await expect(dialog).toBeHidden();

  // Change the basics and the skill group beside what the editor doesn't show.
  let save = saved(page);
  await page.getByLabel("City").fill("Bath");
  await save;
  await openSection(page, "Skills");
  await page.getByRole("button", { name: /Tools/ }).click();
  save = saved(page);
  await page.locator(".entry-row--open").getByLabel("Skills", { exact: true }).fill("SQL, dbt");
  await page.getByRole("button", { name: "Done" }).click();
  await save;

  await page.goto("/settings/data");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export" }).click();
  // CI connects to a remote browser, where a download has no path().
  const file = testInfo.outputPath("export.json");
  await (await download).saveAs(file);
  const text = await readFile(file, "utf8");
  for (const value of ["12 Harbour Row", "BS1 5TY", "Bath", "Expert", "dbt"]) {
    expect(text).toContain(value);
  }
});
