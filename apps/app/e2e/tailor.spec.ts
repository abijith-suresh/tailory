import { join } from "node:path";
import { type Agent, connectAgent, ensureProfile } from "./agent";
import { expect, type Page, test } from "./test";

/**
 * Tailor (/applications/:id/tailor): one application in the section editor. Keep or leave out
 * entries, lines and contact details; reword a line for this application or the profile too;
 * move sections; fit to a page count; saving that fails loudly with a way to try again; the phone preview.
 * Every test starts from the same imported profile and a new application.
 */

const fixture = (name: string) => join(import.meta.dirname, "fixtures", name);
const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 720;

const sidebar = (page: Page) => page.getByRole("navigation", { name: "Application sections" });
const readout = (page: Page) => page.locator(".fit-readout__text");

/** Waits for the next edit to reach the server. */
const saved = (page: Page, name = "changeApplication") =>
  page.waitForResponse((response) => response.url().includes(name) && response.ok());

async function openSection(page: Page, name: string) {
  await sidebar(page)
    .getByRole("link", { name: new RegExp(`^${name}`) })
    .click();
  await expect(page.locator(".pane-head__title")).toHaveText(name);
}

let tailorUrl = "";

// The specs share one database. These tests import their own profile and change it; the profile
// that was there goes back afterwards, for the specs that run after these.
let agent: Agent;
let before: unknown;

test.beforeAll(async ({ baseURL }) => {
  agent = await connectAgent(baseURL as string);
  before = (await agent.call("profile get")).profile;
  await ensureProfile(agent);
});

/** A profile as profile get gives it, as the JSON Resume `replace` reads: lines as text. */
const asJsonResume = (profile: unknown) =>
  JSON.parse(JSON.stringify(profile), (key, value) =>
    key === "highlights" && Array.isArray(value)
      ? value.map((line: { text?: string } | string) =>
          typeof line === "string" ? line : (line.text ?? "")
        )
      : value
  );

test.afterAll(async () => {
  // An empty profile can't be written back; the next spec sets up its own.
  const had = before as { basics?: { name?: string } } | undefined;
  if (had?.basics?.name) await agent.call("profile update", { replace: asJsonResume(before) });
  await agent?.close();
});

test.beforeEach(async ({ page }) => {
  await page.goto("/profile");
  await page.getByRole("button", { name: "Import a resume" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Import a resume" });
  await dialog.locator('input[type="file"]').setInputFiles(fixture("maya.json"));
  await dialog.getByRole("button", { name: "Replace my profile" }).click();
  await expect(dialog).toBeHidden();

  await page.goto("/");
  await page.getByRole("button", { name: "New application" }).first().click();
  const form = page.getByRole("dialog", { name: "New application" });
  await form.getByLabel("Company").fill("Northwind Payments");
  await form.getByLabel("Role").fill("Staff frontend engineer");
  await form
    .getByLabel(/Job description/)
    .fill("Lead our checkout web app. Deep React and TypeScript, measurable performance wins.");
  await form.getByRole("button", { name: "Create application" }).click();
  await page.waitForURL(/\/applications\/[^/]+$/);
  tailorUrl = `${new URL(page.url()).pathname}/tailor`;
  await page.goto(tailorUrl);
  await expect(page.locator(".pane-head__title")).toHaveText("Experience");
});

test("the header links back, and the sidebar counts what each section keeps", async ({ page }) => {
  const back = page.locator(".tailor-back");
  await expect(back).toContainText("Northwind Payments");
  await expect(back).toHaveAttribute("href", tailorUrl.replace(/\/tailor$/, ""));
  await expect(sidebar(page).getByRole("link")).toHaveText([
    "Job",
    "Basics",
    "Summary",
    "Experience4/4",
    "Projects3/3",
    "Education2/2",
    "Volunteering1/1",
    "Awards1/1",
    "Certifications",
    "Skills3/3",
    "Languages3/3",
  ]);
  await expect(page.locator(".pane-head__sub")).toHaveText("4 of 4 on this resume");

  // The job description is a panel on every section, and its own item.
  await page.locator(".jd-peek__summary").click();
  await expect(page.locator(".jd-peek__text")).toContainText("checkout web app");
  await openSection(page, "Projects");
  await expect(page.locator(".jd-peek")).toHaveAttribute("open", "");
  await openSection(page, "Job");
  await expect(page.getByLabel("Company")).toHaveValue("Northwind Payments");
  const save = saved(page);
  await page.getByLabel("Role").fill("Principal frontend engineer");
  await save;
  await expect(back).toContainText("Principal frontend engineer");
});

test("entries, bullets and contact details are left out and put back, and stay visible", async ({
  page,
}) => {
  const intern = page.locator(".tailor-row", { hasText: "Software engineering intern" });
  let save = saved(page);
  await intern.getByRole("checkbox").uncheck();
  await save;
  await expect(intern).toHaveClass(/tailor-row--out/);
  await expect(intern).toContainText("Left out");
  await expect(sidebar(page).getByRole("link", { name: /^Experience/ })).toHaveText(
    "Experience3/4"
  );

  const senior = page.locator(".tailor-row", { hasText: "Senior frontend engineer" });
  await senior.getByRole("button", { name: /Senior frontend engineer/ }).click();
  const line = senior.locator(".tailor-line", { hasText: "Mentored four engineers" });
  save = saved(page);
  await line.getByRole("checkbox").uncheck();
  await save;
  await expect(line).toHaveClass(/tailor-line--out/);
  await expect(senior).toContainText("7 of 8 bullets");

  await openSection(page, "Basics");
  const linkedin = page.locator(".tailor-tick", { hasText: "LinkedIn" });
  save = saved(page);
  await linkedin.getByRole("checkbox").uncheck();
  await save;
  await expect(linkedin).toHaveClass(/tailor-tick--out/);

  await page.reload();
  await expect(
    page.locator(".tailor-tick", { hasText: "LinkedIn" }).getByRole("checkbox")
  ).not.toBeChecked();
  await openSection(page, "Experience");
  await expect(
    page.locator(".tailor-row", { hasText: "Software engineering intern" })
  ).toContainText("Left out");
  await expect(page.locator(".tailor-row", { hasText: "Senior frontend engineer" })).toContainText(
    "7 of 8 bullets"
  );
});

/** Opens the Senior frontend engineer row and rewords the line starting with `start`. */
async function rewordLine(page: Page, start: string, add: string, toProfile: boolean) {
  const senior = page.locator(".tailor-row", { hasText: "Senior frontend engineer" });
  if (!(await senior.locator(".tailor-lines").isVisible())) {
    await senior.getByRole("button", { name: /Senior frontend engineer/ }).click();
  }
  await senior.locator(".tailor-line__reword", { hasText: start }).click();
  const box = page.getByRole("textbox", { name: "Bullet for this application" });
  await expect(box).toBeFocused();
  await box.press("End");
  await box.pressSequentially(add);
  if (toProfile) {
    // The words tick it as well as the box does, and the line stays open.
    await page.getByText("Save to profile too").click();
    await expect(page.getByRole("checkbox", { name: "Save to profile too" })).toBeChecked();
  }
  await box.focus();
  await box.press("Enter");
  return senior;
}

test("a line rewords for this application only, with the profile's words under it", async ({
  page,
}) => {
  const save = saved(page);
  const senior = await rewordLine(
    page,
    "Introduced visual regression",
    " Cut escaped bugs by half.",
    false
  );
  await save;
  const line = senior.locator(".tailor-line", { hasText: "Cut escaped bugs by half." });
  await expect(line.locator(".tailor-line__reword")).toHaveText(
    /in the first year\. Cut escaped bugs by half\.$/
  );
  await expect(line.locator(".reword__from")).toContainText(
    "Profile: Introduced visual regression testing with Playwright, catching 120+ UI regressions before release in the first year."
  );
  await expect(line.locator(".reword__stale")).toHaveCount(0);

  // The profile keeps its words.
  await page.goto("/profile?sec=work");
  await page.getByRole("button", { name: /Senior frontend engineer/ }).click();
  await expect(page.locator(".entry-lines__text").nth(2)).toHaveValue(
    "Introduced visual regression testing with Playwright, catching 120+ UI regressions before release in the first year."
  );

  // Changing the profile since flags the rewording as stale.
  const profileSave = page.waitForResponse((r) => r.url().includes("saveProfileEdit"));
  await page.locator(".entry-lines__text").nth(2).fill("Introduced visual regression testing.");
  await profileSave;
  await page.goto(tailorUrl);
  await page.getByRole("button", { name: /Senior frontend engineer/ }).click();
  const stale = page.locator(".tailor-line", { hasText: "Cut escaped bugs by half." });
  await expect(stale.locator(".reword__from")).toContainText(
    "Profile: Introduced visual regression testing."
  );
  await expect(stale.locator(".reword__stale")).toHaveText("Changed in your profile since");
});

test("Save to profile too puts the new words in the profile", async ({ page }) => {
  const save = saved(page, "saveRewordToProfile");
  const senior = await rewordLine(page, "Ran the WCAG", " Now the company standard.", true);
  await save;
  const line = senior.locator(".tailor-line", { hasText: "Now the company standard." });
  await expect(line.locator(".reword__from")).toHaveCount(0);

  await page.goto("/profile?sec=work");
  await page.getByRole("button", { name: /Senior frontend engineer/ }).click();
  await expect(page.locator(".entry-lines__text").nth(3)).toHaveValue(
    /Now the company standard\.$/
  );
});

test("the headline and summary reword for this application", async ({ page }) => {
  await openSection(page, "Basics");
  const headline = page.getByRole("textbox", { name: "Headline" });
  await headline.fill("Staff frontend engineer, checkout");
  const save = saved(page);
  await headline.blur();
  await save;
  await expect(page.locator(".reword__from")).toContainText("Profile: Senior frontend engineer");

  await openSection(page, "Summary");
  const include = page.getByLabel("Include a summary");
  const left = saved(page);
  await include.uncheck();
  await left;
  await expect(page.getByRole("textbox", { name: "Summary for this application" })).toHaveCount(0);
  await expect(sidebar(page).getByRole("link", { name: /^Summary/ })).toHaveText("SummaryOut");
});

test("sections move up and down for this application", async ({ page }) => {
  const save = saved(page);
  await page.getByRole("button", { name: "Move Experience down the page" }).click();
  await save;
  const links = sidebar(page).getByRole("link");
  await expect(links.nth(3)).toHaveText(/^Projects/);
  await expect(links.nth(4)).toHaveText(/^Experience/);
  await page.reload();
  await expect(sidebar(page).getByRole("link").nth(4)).toHaveText(/^Experience/);
  // The profile's own order is untouched.
  await page.goto("/profile");
  await expect(
    page.getByRole("navigation", { name: "Profile sections" }).getByRole("link").nth(2)
  ).toHaveText(/^Experience/);
});

test("fitting counts down to a green seam, and reports what's over at the tightest", async ({
  page,
}) => {
  test.skip(isPhone(page), "The fit bar is beside the editor on wide screens");
  const pages = page.getByRole("radiogroup", { name: "Pages" });
  await expect(page.locator(".preview__page canvas")).not.toHaveCount(0);

  // Tighten off: two pages run over, with Fit to 2 pages.
  await page.getByRole("switch", { name: "Tighten" }).uncheck();
  await pages.getByText("2", { exact: true }).click();
  await expect(readout(page)).toHaveText(/^\d+ lines? over 2 pages$/);
  await expect(page.locator(".tailor-cut--over")).toBeVisible();
  await expect(page.locator(".fit-readout")).toHaveClass(/fit-readout--over/);

  const counted: string[] = [];
  const watcher = setInterval(() => {
    void readout(page)
      .textContent()
      .then((text) => text && counted.push(text))
      .catch(() => {});
  }, 30);
  await page.getByRole("button", { name: "Fit to 2 pages" }).click();
  await expect(readout(page)).toHaveText("Fits on 2 pages");
  clearInterval(watcher);
  await expect(page.locator(".tailor-cut--fits")).toBeInViewport();
  await expect(page.locator(".toast")).toContainText("Fits on 2 pages");
  await expect(page.getByRole("switch", { name: "Tighten" })).toBeChecked();
  // The readout counted down through real numbers on the way.
  const numbers = counted
    .map((text) => /^(\d+) lines? over/.exec(text)?.[1])
    .filter(Boolean)
    .map(Number);
  expect(new Set(numbers).size).toBeGreaterThan(1);
  expect([...numbers].sort((a, b) => b - a)).toEqual(numbers);

  // Undo turns tightening off again.
  await page.locator(".toast").getByRole("button", { name: "Undo" }).click();
  await expect(page.getByRole("switch", { name: "Tighten" })).not.toBeChecked();
  await expect(readout(page)).toHaveText(/over 2 pages$/);

  // One page is past the floor: tightened as far as it goes, it says so.
  await page.getByRole("switch", { name: "Tighten" }).check();
  await expect(readout(page)).toHaveText("Fits on 2 pages");
  await pages.getByText("1", { exact: true }).click();
  await expect(readout(page)).toHaveText(/lines? over 1 page$/);
  // Without it, Fit isn't offered: it wouldn't.
  await page.getByRole("switch", { name: "Tighten" }).uncheck();
  await expect(readout(page)).toHaveText(/^\d\d lines over 1 page$/);
  await expect(page.locator(".fit-bar__fit")).toHaveCount(0);
  await expect(page.locator(".tailor-cut--fits")).toHaveCount(0);
});

test("a save that fails says so, and Try again sends it", async ({ page, pageErrors }) => {
  await page.route("**/*changeApplication*", (route) => route.abort());
  const intern = page.locator(".tailor-row", { hasText: "Software engineering intern" });
  await intern.getByRole("checkbox").uncheck();
  const toast = page.locator(".toast--error");
  await expect(toast).toContainText("Couldn’t save your last change");
  expect(pageErrors.splice(0)).toEqual(["Failed to load resource: net::ERR_FAILED"]);
  await page.unroute("**/*changeApplication*");
  const save = saved(page);
  await toast.getByRole("button", { name: "Try again" }).click();
  await save;
  await expect(toast).toHaveCount(0);
  await page.reload();
  await expect(
    page.locator(".tailor-row", { hasText: "Software engineering intern" })
  ).toContainText("Left out");
});

test("on a phone the sections are chips and the preview shows the fit", async ({ page }) => {
  test.skip(!isPhone(page), "Phones only");
  await expect(sidebar(page).getByRole("link", { name: /^Experience/ })).toBeInViewport();
  const button = page.locator(".section-editor__fab");
  await expect(button).toHaveText(/Preview · \d+ pages?/);
  await button.click();
  const preview = page.getByRole("dialog", { name: "Preview" });
  await expect(preview).toBeInViewport({ ratio: 0.95 });
  await preview.getByRole("switch", { name: "Tighten" }).uncheck();
  await preview.getByRole("radiogroup", { name: "Pages" }).getByText("1", { exact: true }).click();
  await expect(readout(page)).toHaveText(/lines? over 1 page$/);
  await page.getByRole("button", { name: "Close preview" }).click();
  await expect(button).toHaveText(/Preview · \d+ over/);
});

test("leaving and coming back leaves nothing behind", async ({ page }) => {
  test.skip(isPhone(page), "The fit bar is beside the editor on wide screens");
  await page.getByRole("radiogroup", { name: "Pages" }).getByText("2", { exact: true }).click();
  await expect(page.locator(".tailor-cut--fits")).toBeVisible();
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Profile" })
    .click();
  await expect(page.locator(".section-editor__title")).toHaveText("Profile");
  const leftovers = () =>
    page.evaluate(() => ({
      toasts: document.querySelectorAll(".toast").length,
      cut: document.querySelectorAll(".tailor-cut, .fit-bar").length,
      running: document
        .getAnimations()
        .filter(
          (animation) =>
            animation.playState === "running" &&
            Number.isFinite(animation.effect?.getComputedTiming().endTime)
        ).length,
    }));
  await page.waitForTimeout(700);
  expect(await leftovers()).toEqual({ toasts: 0, cut: 0, running: 0 });

  await page.goBack();
  await expect(page.locator(".pane-head__title")).toHaveText("Experience");
  await expect(page.locator(".tailor-cut--fits")).toHaveCount(0);
  expect((await leftovers()).toasts).toBe(0);
});

test("the preview bar stays on one row, with nothing over anything else", async ({ page }) => {
  const phone = isPhone(page);
  const bar = page.locator(".preview__bar");
  if (phone) await page.locator(".section-editor__fab").click();
  await page.getByRole("switch", { name: "Tighten" }).uncheck();
  await page.getByRole("radiogroup", { name: "Pages" }).getByText("2", { exact: true }).click();
  await expect(page.locator(".fit-bar__fit")).toBeVisible();

  for (const width of phone
    ? [700, 560, 480, 460, 430, 390, 360, 320]
    : [1920, 1440, 1360, 1280, 1120, 1024, 800]) {
    await page.setViewportSize({ width, height: 800 });
    const faults = await bar.evaluate((element) => {
      const boxes = [...element.querySelectorAll("button, .fit-bar__pages, .fit-bar__tighten")]
        .filter((control) => !control.parentElement?.closest("button, .fit-bar__pages"))
        .map((control) => ({
          name: control.getAttribute("aria-label") ?? control.textContent,
          box: control.getBoundingClientRect(),
        }))
        .filter(({ box }) => box.width > 0)
        .sort((a, b) => a.box.left - b.box.left);
      const edge = element.getBoundingClientRect();
      return boxes.flatMap(({ name, box }, index) => {
        const next = boxes[index + 1];
        const over = next && box.right > next.box.left + 0.5 ? [`${name} over ${next.name}`] : [];
        const out = box.right > edge.right + 0.5 ? [`${name} past the edge`] : [];
        return [...over, ...out];
      });
    });
    expect(faults, `at ${width} wide`).toEqual([]);
  }
});
