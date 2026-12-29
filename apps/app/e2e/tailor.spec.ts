import { join } from "node:path";
import { connectAgent, setProfile } from "./agent";
import { openImport } from "./helpers";
import { expect, type Page, test } from "./test";

/**
 * Tailor (/applications/:id/tailor): one application in the section editor. Keep or leave out
 * entries, lines and contact details; reword a line for this application or the profile too;
 * fit to a page count; saving that fails loudly with a way to try again; the phone preview.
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
  await expect(page.locator("#pane-title")).toHaveText(name);
}

let tailorUrl = "";

// The import replaces a profile there is. An empty one takes the file without asking.
test.beforeAll(async ({ baseURL }) => setProfile(await connectAgent(baseURL as string)));

test.beforeEach(async ({ page }) => {
  await page.goto("/profile");
  await openImport(page);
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
  await expect(page.locator("#pane-title")).toHaveText("Experience");
});

test("the header links back, and the sidebar lists what there is to tailor", async ({ page }) => {
  const back = page.locator(".bar__back");
  await expect(page.locator(".pane--side .bar__text")).toHaveText(
    "Northwind PaymentsStaff frontend engineer"
  );
  await expect(back).toHaveAttribute("href", tailorUrl.replace(/\/tailor$/, ""));
  await expect(sidebar(page).getByRole("link")).toHaveText([
    "Job",
    "Basics",
    "Summary",
    "Experience",
    "Projects",
    "Education",
    "Volunteer",
    "Awards",
    "Skills",
    "Languages",
  ]);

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
  await expect(page.locator(".pane--side .bar")).toContainText("Principal frontend engineer");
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
    "Experience1 left out"
  );

  const senior = page.locator(".tailor-row", { hasText: "Senior frontend engineer" });
  // With nothing left out, a row has nothing to count.
  await expect(senior).not.toContainText("bullets");
  await senior.getByRole("button", { name: /Senior frontend engineer/ }).click();
  const line = senior.locator(".tailor-line", { hasText: "Mentored four engineers" });
  save = saved(page);
  await line.getByRole("checkbox").uncheck();
  await save;
  await expect(line).toHaveClass(/tailor-line--out/);
  await expect(senior).toContainText("7 of 8 bullets");
  // The section counts it too, beside the entry.
  await expect(sidebar(page).getByRole("link", { name: /^Experience/ })).toHaveText(
    "Experience2 left out"
  );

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

test("a group's skills are reworded and left out for one job, named or not", async ({
  page,
  baseURL,
}) => {
  const agent = await connectAgent(baseURL as string);
  // A plain list, as a resume file often has, is a group without a name.
  await agent.call("profile update", {
    add: [{ section: "skills", entry: { keywords: ["Figma", "Storybook", "Sketch"] } }],
  });
  await page.goto(`${tailorUrl}?sec=skills`);
  const row = (words: string) => page.locator(".tailor-row", { hasText: words });
  const box = page.getByRole("textbox", { name: "Skills for this application" });

  // A group shows its list without being opened.
  await row("Languages").getByRole("button", { name: "TypeScript, JavaScript" }).click();
  await box.fill("TypeScript, CSS");
  let save = saved(page);
  await box.press("Enter");
  await save;
  await expect(row("Languages").locator(".reword__from")).toContainText(
    "Profile: TypeScript, JavaScript, HTML, CSS, GLSL"
  );

  // A named group can print its name alone.
  save = saved(page);
  await page.getByRole("checkbox", { name: /^Frameworks: React/ }).uncheck();
  await save;
  await expect(page.locator(".entry-row__when")).toHaveText(["", "", ""]);

  // One without a name is its list: one tick, which leaves it out.
  const plain = row("Figma, Storybook, Sketch");
  await expect(plain.getByRole("checkbox")).toHaveCount(1);
  save = saved(page);
  await plain.getByRole("checkbox").uncheck();
  await save;
  if (!isPhone(page)) {
    await expect(sidebar(page).getByRole("link", { name: /^Skills/ })).toContainText("2 left out");
  }

  const application = tailorUrl.split("/")[2] as string;
  const { resume } = (await agent.call("application get", { id: application, resume: true })) as {
    resume: { skills: { name?: string; keywords?: string[] }[] };
  };
  expect(resume.skills.map(({ name, keywords }) => [name, keywords])).toEqual([
    ["Languages", ["TypeScript", "CSS"]],
    ["Frameworks", undefined],
    ["Practice", expect.arrayContaining(["Playwright"])],
  ]);

  // The profile has its own words until they are saved to it.
  await row("Languages").getByRole("button", { name: "TypeScript, CSS" }).click();
  await box.press("End");
  await box.pressSequentially(", Rust");
  await page.getByText("Save to profile too").click();
  save = saved(page, "saveRewordToProfile");
  await box.press("Enter");
  await save;
  await expect(row("Languages").locator(".reword__from")).toHaveCount(0);
  const { profile } = (await agent.call("profile get")) as {
    profile: { skills: { keywords?: string[] }[] };
  };
  expect(profile.skills[0]?.keywords).toEqual(["TypeScript", "CSS", "Rust"]);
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

test("words typed while the profile is being saved to stay", async ({ page }) => {
  let answer = () => {};
  const held = new Promise<void>((resolve) => {
    answer = resolve;
  });
  await page.route(/saveRewordToProfile/, async (route) => {
    const response = await route.fetch();
    await held;
    await route.fulfill({ response });
  });
  const senior = await rewordLine(page, "Mentored four", " FIRST.", true);
  await senior.locator(".tailor-line__reword", { hasText: "FIRST." }).click();
  const box = page.getByRole("textbox", { name: "Bullet for this application" });
  await box.press("End");
  await box.pressSequentially(" SECOND.");

  const profileSave = saved(page, "saveRewordToProfile");
  answer();
  await profileSave;
  // What the answer does shows under the box: the profile has the first words.
  await expect(senior.locator(".reword__from")).toHaveText(/FIRST\.$/);
  await expect(box).toHaveValue(/ FIRST\. SECOND\.$/);
  const save = saved(page);
  await box.press("Enter");
  await save;

  await page.reload();
  await page.getByRole("button", { name: /Senior frontend engineer/ }).click();
  const line = page.locator(".tailor-line", { hasText: "Mentored four" });
  await expect(line.locator(".tailor-line__reword")).toHaveText(/ FIRST\. SECOND\.$/);
  await expect(line.locator(".reword__from")).toHaveText(/ FIRST\.$/);
  await expect(line.locator(".reword__stale")).toHaveCount(0);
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
  await expect(sidebar(page).getByRole("link", { name: /^Summary/ })).toHaveText("SummaryLeft out");
});

test("fitting lands on a green seam, without counting, and reports what's over", async ({
  page,
}) => {
  test.skip(isPhone(page), "The fit bar is beside the editor on wide screens");
  const pages = page.getByRole("radiogroup", { name: "Pages" });
  const tighten = page.getByRole("switch", { name: "Tighten" });
  await expect(page.locator(".sheet canvas")).not.toHaveCount(0);

  // Without a target there is nothing to tighten.
  await expect(tighten).toHaveCount(0);
  await pages.getByText("2", { exact: true }).click();
  await expect(readout(page)).toHaveText("Fits on 2 pages");
  await tighten.uncheck();
  await expect(readout(page)).toHaveText(/^\d+ lines? over 2 pages$/);
  await expect(page.locator(".cut-line")).toBeVisible();
  await expect(page.locator(".fit-readout")).toHaveClass(/fit-readout--over/);
  // The switch fits it, with no button beside it that does the same.
  await expect(page.getByRole("button", { name: /^Fit/ })).toHaveCount(0);

  // The count goes from what it was to where it lands.
  await readout(page).evaluate((element) => {
    const said: string[] = [];
    Object.assign(window, { said });
    new MutationObserver(() => said.push(element.textContent ?? "")).observe(element, {
      childList: true,
      characterData: true,
      subtree: true,
    });
  });
  await tighten.check();
  await expect(readout(page)).toHaveText("Fits on 2 pages");
  await expect(page.locator(".seam")).toBeInViewport();
  await expect(page.locator(".toast:not([data-leaving])")).toContainText("Fits on 2 pages");
  const said = await page.evaluate(() => (window as unknown as { said: string[] }).said);
  expect([...new Set(said)]).toEqual(["Fits on 2 pages"]);

  // Undo turns tightening off again.
  await page.locator(".toast:not([data-leaving])").getByRole("button", { name: "Undo" }).click();
  await expect(tighten).not.toBeChecked();
  await expect(readout(page)).toHaveText(/over 2 pages$/);

  // One page is past the floor: tightened as far as it goes, it says so.
  await tighten.check();
  await expect(readout(page)).toHaveText("Fits on 2 pages");
  await pages.getByText("1", { exact: true }).click();
  await expect(readout(page)).toHaveText(/lines? over 1 page$/);
  await expect(page.locator(".seam")).toHaveCount(0);

  // The target can be taken away again, and stays away.
  const save = saved(page);
  await pages.getByText("Any", { exact: true }).click();
  await save;
  await expect(readout(page)).toHaveText(/^\d pages?$/);
  await expect(tighten).toHaveCount(0);
  await expect(page.locator(".cut-line, .seam")).toHaveCount(0);
  await page.reload();
  await expect(pages.getByRole("radio", { name: "Any" })).toBeChecked();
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
  await expect(preview.getByText("Pages", { exact: true })).toBeVisible();
  await preview.getByRole("radiogroup", { name: "Pages" }).getByText("1", { exact: true }).click();
  await preview.getByRole("switch", { name: "Tighten" }).uncheck();
  await expect(readout(page)).toHaveText(/lines? over 1 page$/);
  await page.getByRole("button", { name: "Close preview" }).click();
  await expect(button).toHaveText(/Preview · \d+ lines? over/);
});

test("leaving and coming back leaves nothing behind", async ({ page }) => {
  test.skip(isPhone(page), "The fit bar is beside the editor on wide screens");
  await page.getByRole("radiogroup", { name: "Pages" }).getByText("2", { exact: true }).click();
  await expect(page.locator(".seam")).toBeVisible();
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Profile" })
    .click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Profile");
  const leftovers = () =>
    page.evaluate(() => ({
      toasts: document.querySelectorAll(".toast").length,
      cut: document.querySelectorAll(".seam, .fit-bar").length,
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
  await expect(page.locator("#pane-title")).toHaveText("Experience");
  await expect(page.locator(".seam")).toHaveCount(0);
  expect((await leftovers()).toasts).toBe(0);
});

test("nothing in the preview bar is over anything else, and nothing is cut", async ({ page }) => {
  const phone = isPhone(page);
  const bar = page.locator(".section-editor__preview .bar");
  if (phone) await page.locator(".section-editor__fab").click();
  await page.getByRole("radiogroup", { name: "Pages" }).getByText("2", { exact: true }).click();
  await page.getByRole("switch", { name: "Tighten" }).uncheck();
  await expect(page.locator(".fit-readout")).toHaveClass(/fit-readout--over/);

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
        // On a phone the fit controls have a row of their own.
        const next = boxes
          .slice(index + 1)
          .find((other) => other.box.top < box.bottom && other.box.bottom > box.top);
        const over = next && box.right > next.box.left + 0.5 ? [`${name} over ${next.name}`] : [];
        const out = box.right > edge.right + 0.5 ? [`${name} past the edge`] : [];
        return [...over, ...out];
      });
    });
    expect(faults, `at ${width} wide`).toEqual([]);
  }
});
