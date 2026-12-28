import { ensureProfile, firstPass, PROFILE } from "./agent";
import { claude, expect, type Page, test } from "./tailory";

/**
 * Tailory stops, on its own or for an update, while its pages are open. They say so, keep what was
 * typed, and carry on when it is back.
 */

test.beforeEach(() => ensureProfile(claude));

// The browser itself logs each request that finds no server, and the page what it couldn't show.
test.afterEach(({ pageErrors }) => {
  const unexpected = pageErrors
    .splice(0)
    .filter((text) => !/Failed to load resource|Failed to fetch|dynamically imported/.test(text));
  expect(unexpected).toEqual([]);
});

const notice = (page: Page) =>
  page.locator(".toast").filter({ hasText: "Tailory isn’t running. Start it with" });
const failure = (page: Page) => page.locator(".toast--error:not([data-leaving])");
const PAGES = { Applications: "/", Profile: "/profile", Settings: "/settings" };
const nav = (page: Page, name: keyof typeof PAGES) =>
  page.locator(`.app-nav__link[href="${PAGES[name]}"]`);

test("nothing typed is lost while Tailory is stopped, and it saves when Tailory is back", async ({
  page,
  tailory,
}) => {
  const id = await firstPass(claude, { company: "Saltmarsh", role: "Engineer" });
  await page.goto(`/applications/${id}`);
  await expect(page.locator(".sheet canvas").first()).toBeVisible();

  await tailory.stop();
  await expect(notice(page)).toContainText("This page carries on when it’s back.");
  const notes = page.getByRole("textbox", { name: "Notes" });
  await notes.fill("Call Maria on Monday");
  // Leaving would lose the notes, so the page stays.
  await nav(page, "Applications").click();
  await expect(failure(page)).toBeVisible();
  await expect(notes).toHaveValue("Call Maria on Monday");
  await expect(page).toHaveURL(new RegExp(`/applications/${id}$`));

  await tailory.start();
  await expect(notice(page)).toHaveCount(0);
  await expect(failure(page)).toHaveCount(0);
  await expect(notes).toHaveValue("Call Maria on Monday");
  await expect
    .poll(() => claude.call("application get", { id }))
    .toMatchObject({ notes: "Call Maria on Monday" });
  await nav(page, "Applications").click();
  await expect(page.getByRole("link", { name: "Saltmarsh" })).toBeVisible();
});

test("clicking through a stopped Tailory always shows the app, and the page opens once it is back", async ({
  page,
  tailory,
}) => {
  await firstPass(claude, { company: "Saltmarsh", role: "Engineer" });
  await page.goto("/");
  await expect(page.locator(".board-card img")).toHaveCount(1);
  await tailory.stop();

  const problem = page.getByRole("heading", { name: "This page couldn’t open" });
  for (const name of ["Profile", "Applications", "Profile"] as const) {
    await nav(page, name).click();
    await expect(problem).toBeVisible();
    await expect(notice(page)).toBeVisible();
  }
  // Settings opens without the server. Only the version isn't known, and stays out.
  const asked = page.waitForEvent("requestfailed", (request) => /getVersion/.test(request.url()));
  await nav(page, "Settings").click();
  await asked;
  await page.waitForTimeout(300);
  await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
  await expect(page.getByRole("radio", { name: "Dark" })).toBeVisible();
  await expect(page.getByText("Version")).toHaveCount(0);
  await nav(page, "Applications").click();
  await expect(problem).toBeVisible();

  await tailory.start();
  await expect(page.getByRole("link", { name: "Saltmarsh" })).toBeVisible();
  await expect(notice(page)).toHaveCount(0);

  // Opened without the server, Settings says the version once there is one.
  await tailory.stop();
  await expect(notice(page)).toBeVisible();
  await nav(page, "Settings").click();
  await tailory.start();
  await expect(page.getByText("Version")).toBeVisible();
});

test("a write that finds no server says so and changes nothing on the page", async ({
  page,
  tailory,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "New application" }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Company").fill("Harbour");
  await dialog.getByLabel("Role").fill("Engineer");
  await tailory.stop();
  await dialog.getByRole("button", { name: /^(Create|Add)/ }).click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await expect(dialog.getByLabel("Company")).toHaveValue("Harbour");

  await tailory.start();
  await dialog.getByRole("button", { name: /^(Create|Add)/ }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Harbour");
});

test("a tab from before an update keeps its text, and Try again saves it", async ({
  page,
  tailory,
  newerBuild,
}) => {
  await page.goto("/profile");
  const headline = page.getByLabel("Headline", { exact: true });
  await expect(page.locator(".sheet canvas, .section-editor__fab").first()).toBeVisible();
  // Only the person saves here: the tab doesn't get to notice that Tailory is back.
  await page.route("**/presence", (route) => route.abort());
  await tailory.stop();
  await headline.fill("Staff engineer");
  const failed = failure(page);
  await expect(failed).toContainText("It’s only in this tab for now.");

  await tailory.start(newerBuild);
  await expect(headline).toHaveValue("Staff engineer");
  await failed.getByRole("button", { name: "Try again" }).click();
  await expect(failed).toHaveCount(0);

  // A page of the old build, with files the new one doesn't have, opens as the new build's.
  await page.unroute("**/presence");
  await expect(notice(page)).toHaveCount(0);
  await nav(page, "Applications").click();
  await expect(page.locator('script[src*="newer-"], link[href*="newer-"]').first()).toBeAttached();
  await nav(page, "Profile").click();
  await expect(headline).toHaveValue("Staff engineer");
});

test("a tab nobody is using moves to the new build by itself", async ({
  page,
  tailory,
  newerBuild,
}) => {
  await page.goto("/profile");
  await expect(page.getByLabel("Headline", { exact: true })).toHaveValue(PROFILE.basics.label);
  await tailory.stop();
  await expect(notice(page)).toBeVisible();
  await tailory.start(newerBuild);
  await expect(page.locator('script[src*="newer-"], link[href*="newer-"]').first()).toBeAttached();
  await expect(page.getByLabel("Headline", { exact: true })).toHaveValue(PROFILE.basics.label);
});

test("a tab where only text was clicked moves to the new build too", async ({
  page,
  tailory,
  newerBuild,
}) => {
  await page.goto("/profile");
  await page.getByRole("heading", { name: "Basics" }).click();
  await tailory.stop();
  await tailory.start(newerBuild);
  await expect(page.locator('script[src*="newer-"], link[href*="newer-"]').first()).toBeAttached();
});

test("a tab that is being typed in says that Tailory was updated", async ({
  page,
  tailory,
  newerBuild,
}) => {
  await page.goto("/profile");
  const headline = page.getByLabel("Headline", { exact: true });
  await headline.click();
  await tailory.stop();
  await tailory.start(newerBuild);
  const updated = page.locator(".toast", { hasText: "Tailory was updated." });
  await expect(updated).toBeVisible();
  await headline.fill("Staff engineer");
  await updated.getByRole("button", { name: "Reload" }).click();
  await expect(page.locator('script[src*="newer-"], link[href*="newer-"]').first()).toBeAttached();
  await expect(headline).toHaveValue("Staff engineer");
});
