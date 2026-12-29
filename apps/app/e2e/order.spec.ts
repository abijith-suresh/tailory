import { openImport } from "./helpers";
import { claude, expect, type Page, test } from "./tailory";

/**
 * Sections are put in order in the side bar: by dragging a row with a mouse or its grip with a
 * finger, from the grip's menu, with Alt and the arrows, and on a phone in a dialog. The printed
 * page follows. Sections with nothing in them wait under "Add section".
 */

const RESUME = {
  basics: {
    name: "Ada Tester",
    email: "ada@example.com",
    summary: "Builds quick and quiet interfaces.",
  },
  work: [
    { name: "Cartwheel", position: "Engineer", startDate: "2022-01", highlights: ["Ran it."] },
    { name: "Fernway", position: "Developer", startDate: "2019-01", endDate: "2021-12" },
  ],
  projects: [{ name: "Tidepool", highlights: ["Renders a million rows."] }],
  education: [{ institution: "Atlantic Institute", area: "Design", startDate: "2015-09" }],
  skills: [{ name: "Tools", keywords: ["Vite"] }],
};

/** The rows of the profile above, as they start. */
const PROFILE_ROWS = ["Basics", "Summary", "Experience", "Projects", "Education", "Skills"];
/** Projects moved above Experience. */
const PROJECTS_FIRST = ["Basics", "Summary", "Projects", "Experience", "Education", "Skills"];

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 720;
const nav = (page: Page) =>
  page.getByRole("navigation", { name: /^(Profile|Application) sections/ });
const link = (page: Page, name: string) =>
  nav(page).getByRole("link", { name: new RegExp(`^${name}`) });
const rows = (page: Page) => nav(page).locator(".sidenav__link:not(.sidenav__add) .sidenav__label");
const grip = (page: Page, name: string) =>
  page.getByRole("button", { name: `Move ${name}`, exact: true });

/** The headings the latest preview printed, in the order they print. */
function watchPrint(page: Page) {
  let pdf = "";
  page.on("response", async (response) => {
    if (!/previewProfile|previewTailored/.test(response.url())) return;
    const body = await response.text().catch(() => "");
    pdf = /JVBERi0[\w+/=]+/.exec(body)?.[0] ?? pdf;
  });
  return async () => {
    if (!pdf) return [];
    const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const printed = await getDocument({ data: new Uint8Array(Buffer.from(pdf, "base64")) }).promise;
    const headings: string[] = [];
    for (let number = 1; number <= printed.numPages; number++) {
      const content = await (await printed.getPage(number)).getTextContent();
      for (const item of content.items) {
        const text = "str" in item ? item.str.trim().toLowerCase() : "";
        if (["experience", "projects", "education", "skills"].includes(text)) headings.push(text);
      }
    }
    return headings;
  };
}

/** Imports the profile above, the way a person does, so nothing waits for review. */
async function importProfile(page: Page) {
  await page.goto("/profile");
  await openImport(page);
  const dialog = page.getByRole("dialog", { name: "Import a resume" });
  await dialog.locator('input[type="file"]').setInputFiles({
    name: "resume.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(RESUME)),
  });
  await dialog.getByRole("button", { name: /^Import/ }).click();
  await expect(dialog).toBeHidden();
}

async function openProfile(page: Page, section = "basics") {
  await importProfile(page);
  const printed = watchPrint(page);
  await page.goto(`/profile?sec=${section}`);
  await expect.poll(printed).toEqual(["experience", "projects", "education", "skills"]);
  return printed;
}

async function openTailor(page: Page, section = "work") {
  await importProfile(page);
  const made = await claude.call("application create", { company: "Saltmarsh", role: "Engineer" });
  const printed = watchPrint(page);
  await page.goto(`/applications/${(made as { id: string }).id}/tailor?sec=${section}`);
  await expect.poll(printed).toEqual(["experience", "projects", "education", "skills"]);
  return printed;
}

const PROJECTS_PRINT_FIRST = ["projects", "experience", "education", "skills"];

/** Takes a row's middle to another's with the mouse, and holds it there. */
async function carry(page: Page, from: string, to: string) {
  const a = await link(page, from).boundingBox();
  const b = await link(page, to).boundingBox();
  if (!a || !b) throw new Error("no rows");
  await page.mouse.move(a.x + 40, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + 40, b.y + b.height / 2, { steps: 8 });
}

/** Where each row's mark of the current one is, against its row: it travels with it. */
const markOffRow = (page: Page) =>
  nav(page)
    .locator('[aria-current="true"]')
    .evaluate((current) => {
      const mark = current.querySelector(".here")?.getBoundingClientRect();
      return Math.round((mark?.top ?? 0) - current.getBoundingClientRect().top);
    });

test.describe("with a mouse and keys", () => {
  test.beforeEach(({ page }) => {
    test.skip(isPhone(page), "A phone reorders in a dialog");
  });

  test("dragging a row moves its section, and a click still selects", async ({ page }) => {
    const printed = await openProfile(page, "work");
    await expect(rows(page)).toHaveText(PROFILE_ROWS);

    await carry(page, "Projects", "Experience");
    // Held, not dropped: the rows have made room, and nothing is saved or printed yet.
    await expect(rows(page)).toHaveText(PROJECTS_FIRST);
    expect(await printed()).toEqual(["experience", "projects", "education", "skills"]);
    await page.mouse.up();

    await expect.poll(printed).toEqual(PROJECTS_PRINT_FIRST);
    await expect(rows(page)).toHaveText(PROJECTS_FIRST);
    // The drag selected nothing.
    await expect(link(page, "Experience")).toHaveAttribute("aria-current", "true");
    await page.reload();
    await expect(rows(page)).toHaveText(PROJECTS_FIRST);

    // A press that hardly moves is a click.
    const box = await link(page, "Projects").boundingBox();
    if (!box) throw new Error("no row");
    await page.mouse.move(box.x + 40, box.y + 10);
    await page.mouse.down();
    await page.mouse.move(box.x + 41, box.y + 12);
    await page.mouse.up();
    await expect(page.locator("#pane-title")).toHaveText("Projects");
    await expect(rows(page)).toHaveText(PROJECTS_FIRST);
  });

  test("the current row's mark travels with it while it is dragged", async ({ page }) => {
    await openProfile(page, "work");
    await carry(page, "Experience", "Skills");
    await expect(rows(page)).toHaveText([
      "Basics",
      "Summary",
      "Projects",
      "Education",
      "Skills",
      "Experience",
    ]);
    expect(await markOffRow(page)).toBe(0);
    await page.mouse.up();
    await expect.poll(() => markOffRow(page)).toBe(0);
  });

  test("Basics stays first, whatever is dragged over it", async ({ page }) => {
    await openProfile(page);
    await expect(grip(page, "Basics")).toHaveCount(0);
    await carry(page, "Education", "Basics");
    await page.mouse.up();
    await expect(rows(page)).toHaveText([
      "Basics",
      "Education",
      "Summary",
      "Experience",
      "Projects",
      "Skills",
    ]);
  });

  test("Escape or a window losing focus puts a dragged row back", async ({ page }) => {
    const printed = await openProfile(page, "work");
    await carry(page, "Projects", "Summary");
    await page.keyboard.press("Escape");
    await expect(rows(page)).toHaveText(PROFILE_ROWS);
    await page.mouse.up();
    // Letting go of a drag that was called off selects nothing.
    await expect(link(page, "Experience")).toHaveAttribute("aria-current", "true");

    await carry(page, "Projects", "Summary");
    await page.evaluate(() => window.dispatchEvent(new Event("blur")));
    await expect(rows(page)).toHaveText(PROFILE_ROWS);
    await page.mouse.up();
    await expect(page.locator(".sidenav__row--held")).toHaveCount(0);
    await expect(page.locator("html.side-dragging")).toHaveCount(0);
    expect(await printed()).toEqual(["experience", "projects", "education", "skills"]);
  });

  test("an agent's change that arrives mid-drag leaves the drag whole", async ({ page }) => {
    await openProfile(page, "work");
    await carry(page, "Projects", "Experience");
    await claude.call("profile update", {
      add: [{ section: "languages", entry: { language: "Spanish" } }],
    });
    const joined = [...PROJECTS_FIRST, "Languages changes to review"];
    await expect(rows(page)).toHaveText(joined);
    await page.mouse.up();
    await expect(rows(page)).toHaveText(joined);
    await expect(page.locator(".sidenav__row--held")).toHaveCount(0);
  });

  test("the grip's menu moves a section up and down", async ({ page }) => {
    const printed = await openProfile(page);
    await link(page, "Projects").hover();
    await expect(grip(page, "Projects")).toHaveCSS("opacity", "1");
    await expect(grip(page, "Skills")).toHaveCSS("opacity", "0");

    await grip(page, "Projects").click();
    await page.getByRole("menuitem", { name: "Move up" }).click();
    await expect.poll(printed).toEqual(PROJECTS_PRINT_FIRST);
    await expect(rows(page)).toHaveText(PROJECTS_FIRST);
    await expect(grip(page, "Projects")).toBeFocused();

    await grip(page, "Projects").click();
    await page.getByRole("menuitem", { name: "Move down" }).click();
    await expect.poll(printed).toEqual(["experience", "projects", "education", "skills"]);
    await expect(rows(page)).toHaveText(PROFILE_ROWS);

    // The last one has nowhere down to go.
    await grip(page, "Skills").click();
    await expect(page.getByRole("menuitem", { name: "Move down" })).toBeDisabled();
  });

  test("Alt and the arrows move the focused row, and say where it is", async ({ page }) => {
    const printed = await openProfile(page);
    await link(page, "Projects").focus();
    await page.keyboard.press("Alt+ArrowUp");
    await expect.poll(printed).toEqual(PROJECTS_PRINT_FIRST);
    await expect(rows(page)).toHaveText(PROJECTS_FIRST);
    await expect(link(page, "Projects")).toBeFocused();
    await expect(nav(page).locator("[aria-live]")).toHaveText("Projects, 3 of 6");

    await page.keyboard.press("Alt+ArrowDown");
    await expect(link(page, "Projects")).toBeFocused();
    await expect(nav(page).locator("[aria-live]")).toHaveText("Projects, 4 of 6");
    await expect.poll(printed).toEqual(["experience", "projects", "education", "skills"]);
    // Nothing was selected on the way.
    await expect(link(page, "Basics")).toHaveAttribute("aria-current", "true");
  });

  test("with reduced motion the order changes at once, and nothing travels", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openProfile(page);
    await link(page, "Projects").focus();
    await page.keyboard.press("Alt+ArrowUp");
    expect(
      await page.evaluate(
        () =>
          document
            .getAnimations()
            .filter((animation) =>
              (animation.effect as KeyframeEffect)
                .getKeyframes()
                .some((frame) => "translate" in frame)
            ).length
      )
    ).toBe(0);
    await expect(rows(page)).toHaveText(PROJECTS_FIRST);
  });

  test("in Tailor a move is for this application, and a row says what is left out", async ({
    page,
  }) => {
    const printed = await openTailor(page);
    await expect(rows(page)).toHaveText(["Job", ...PROFILE_ROWS]);
    await expect(grip(page, "Job")).toHaveCount(0);
    await expect(grip(page, "Basics")).toHaveCount(0);
    await expect(nav(page).locator(".sidenav__note")).toHaveCount(0);

    await carry(page, "Projects", "Experience");
    await page.mouse.up();
    await expect.poll(printed).toEqual(PROJECTS_PRINT_FIRST);
    await page.reload();
    await expect(rows(page)).toHaveText(["Job", ...PROJECTS_FIRST]);

    await page.getByRole("checkbox", { name: /Developer/ }).uncheck();
    await expect(link(page, "Experience")).toHaveText("Experience1 left out");
    await page.getByRole("checkbox", { name: /Engineer/ }).uncheck();
    await expect(link(page, "Experience")).toHaveText("ExperienceLeft out");

    // The profile keeps its own order.
    await page.goto("/profile");
    await expect(rows(page)).toHaveText(PROFILE_ROWS);
  });
});

test.describe("with a finger, on a wide screen", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 1180, height: 340 } });

  test.beforeEach(({ browserName }, info) => {
    test.skip(browserName !== "chromium" || info.project.name !== "desktop-light", "Once");
  });

  /** A finger down, moved in steps and lifted. */
  async function swipe(page: Page, from: { x: number; y: number }, by: number) {
    const touch = await page.context().newCDPSession(page);
    const send = (type: "touchStart" | "touchMove" | "touchEnd", y?: number) =>
      touch.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: y === undefined ? [] : [{ x: from.x, y }],
      });
    await send("touchStart", from.y);
    for (let step = 1; step <= 10; step++) await send("touchMove", from.y + (by * step) / 10);
    await send("touchEnd");
  }

  const middle = async (page: Page, name: string, of = link) => {
    const box = await of(page, name).boundingBox();
    if (!box) throw new Error("no row");
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };

  test("a swipe scrolls the list, and only the grip drags", async ({ page }) => {
    const printed = await openProfile(page);
    const side = page.locator(".section-editor__side");
    // Every grip shows, with 44px to hit.
    await expect(grip(page, "Projects")).toHaveCSS("opacity", "1");
    const box = await grip(page, "Projects").boundingBox();
    expect([box?.width, box?.height]).toEqual([44, 44]);

    await swipe(page, await middle(page, "Projects"), -150);
    await expect.poll(() => side.evaluate((element) => element.scrollTop)).toBeGreaterThan(50);
    await expect(rows(page)).toHaveText(PROFILE_ROWS);
    await side.evaluate((element) => element.scrollTo(0, 0));

    // From the grip, one row up.
    const from = await middle(page, "Projects", grip);
    const to = await middle(page, "Experience");
    await swipe(page, from, to.y - from.y);
    await expect(rows(page)).toHaveText(PROJECTS_FIRST);
    await expect.poll(printed).toEqual(PROJECTS_PRINT_FIRST);
    await expect(page.getByRole("menu")).toBeHidden();
  });
});

test.describe("on a phone", () => {
  test.beforeEach(({ page }) => {
    test.skip(!isPhone(page), "Phones only");
  });

  for (const [name, open] of [
    ["Profile", openProfile],
    ["Tailor", openTailor],
  ] as const) {
    test(`⋯ in ${name} reorders the sections in a dialog`, async ({ page }) => {
      const printed = await open(page);
      // A strip of chips has no grips.
      await expect(grip(page, "Projects")).toBeHidden();
      const more = page.locator(".pane--side").getByRole("button", { name: "More", exact: true });
      await more.click();
      await page.getByRole("menuitem", { name: "Reorder sections" }).click();

      const dialog = page.getByRole("dialog", { name: "Reorder sections" });
      const box = await dialog.getByRole("button", { name: "Move Projects" }).boundingBox();
      expect([box?.width, box?.height]).toEqual([44, 44]);
      // All of it is in the dialog, which has nothing to scroll to sideways.
      expect(await dialog.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
      await dialog.getByRole("button", { name: "Move Projects" }).click();
      await page.getByRole("menuitem", { name: "Move up" }).click();
      await expect.poll(printed).toEqual(PROJECTS_PRINT_FIRST);
      const labels = dialog.locator(".sidenav__label");
      await expect(labels.filter({ hasText: /Experience|Projects/ })).toHaveText([
        "Projects",
        "Experience",
      ]);

      await dialog.getByRole("button", { name: "Close" }).click();
      await expect(dialog).toBeHidden();
      await expect(more).toBeFocused();
      await expect(rows(page).filter({ hasText: /Experience|Projects/ })).toHaveText([
        "Projects",
        "Experience",
      ]);
    });
  }
});

test("an empty section is added, filled and emptied without getting lost", async ({ page }) => {
  await importProfile(page);
  await page.goto("/profile");
  const add = nav(page).getByRole("button", { name: "Add section" });
  const choose = async (name: string) => {
    await add.click();
    await page.getByRole("menuitem", { name }).click();
  };
  const dialog = page.getByRole("dialog", { name: "Add certificate" });
  const listed = link(page, "Certifications");

  await expect(listed).toHaveCount(0);
  await choose("Certifications");
  // Ready to type, and left empty.
  await expect(dialog.getByRole("textbox", { name: "Certificate" })).toBeFocused();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(listed).toHaveAttribute("aria-current", "true");
  await link(page, "Basics").click();
  await expect(listed).toHaveCount(0);

  await choose("Certifications");
  await dialog.getByRole("textbox", { name: "Certificate" }).fill("First aid");
  await dialog.getByRole("button", { name: "Add certificate" }).click();
  await link(page, "Basics").click();
  await expect(rows(page)).toHaveText([
    "Basics",
    "Summary",
    "Experience",
    "Projects",
    "Education",
    "Certifications",
    "Skills",
  ]);

  // Emptied, it stays while it is open, and goes back once it is left.
  await listed.click();
  await page.getByRole("button", { name: /^First aid/ }).click();
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(page.getByText("No certificates yet.")).toBeVisible();
  await expect(listed).toHaveAttribute("aria-current", "true");
  await link(page, "Basics").click();
  await expect(listed).toHaveCount(0);
  await add.click();
  await expect(page.getByRole("menuitem", { name: "Certifications" })).toBeVisible();
});

test("a summary from Add section is ready to type", async ({ page }) => {
  await page.goto("/profile");
  await page.getByRole("button", { name: "Fill it in by hand" }).click();
  await nav(page).getByRole("button", { name: "Add section" }).click();
  await page.getByRole("menuitem", { name: "Summary" }).click();
  await expect(page.getByRole("textbox", { name: "Summary" })).toBeFocused();
  await page.keyboard.type("Builds things.");
  await link(page, "Basics").click();
  await expect(link(page, "Summary")).toBeVisible();
});

test("a section an agent fills joins the list without taking focus", async ({ page }) => {
  await openProfile(page);
  const email = page.getByRole("textbox", { name: "Email" });
  await email.click();
  await expect(link(page, "Languages")).toHaveCount(0);
  await claude.call("profile update", {
    add: [{ section: "languages", entry: { language: "Spanish" } }],
  });
  await expect(link(page, "Languages")).toHaveText(/changes to review/);
  await expect(email).toBeFocused();
});

test("a row keeps the keyboard when an agent moves it, where a move would take it", async ({
  page,
}) => {
  // As in a browser without `moveBefore`: an element that changes places is taken out to be put in.
  await page.addInitScript(() => {
    delete (Element.prototype as { moveBefore?: unknown }).moveBefore;
  });
  await openProfile(page);
  // Which rows are taken out to make an order is Solid's choice, so every row has a turn.
  const sections = ["work", "projects", "education", "skills"];
  const names = ["Experience", "Projects", "Education", "Skills"];
  for (const [turn, name] of names.entries()) {
    const reversed = turn % 2 === 0;
    await link(page, name).focus();
    await claude.call("profile update", {
      sectionOrder: ["summary", ...(reversed ? sections.toReversed() : sections)],
    });
    await expect(rows(page)).toHaveText(
      ["Basics", "Summary", ...(reversed ? names.toReversed() : names)].map(
        (row) => new RegExp(`^${row}`)
      )
    );
    await expect(link(page, name)).toBeFocused();
  }
});
