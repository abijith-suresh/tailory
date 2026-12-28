import { NORTHWIND, PROFILE, profileIds } from "./agent";
import { bar, keepAll } from "./review";
import { claude, expect, type Page, test } from "./tailory";

/**
 * The resume beside Profile and Tailor: pointing at it tints what a click opens in the form, and the
 * pages stay where they are, through redraws too. The words are found on the page as it was printed.
 */

const EVERY = {
  ...PROFILE,
  basics: { ...PROFILE.basics, summary: "Builds quick and quiet interfaces." },
  work: PROFILE.work.slice(0, 2),
  education: [
    {
      institution: "Atlantic Institute",
      studyType: "MSc",
      area: "Interaction",
      courses: ["Perception", "Typography"],
    },
  ],
  projects: [
    {
      name: "Tidepool",
      description: "A data grid.",
      keywords: ["Rust", "Wasm"],
      highlights: ["Renders a million rows."],
    },
  ],
  volunteer: [
    { organization: "Codebar", position: "Coach", highlights: ["Runs a monthly evening."] },
  ],
  awards: [{ title: "Speaker of the year", awarder: "Webconf" }],
  certificates: [{ name: "Accessibility core", issuer: "IAAP" }],
  publications: [{ name: "Quiet pages", publisher: "Smashing" }],
  skills: [
    { name: "Languages", keywords: ["TypeScript", "GLSL"] },
    { name: "Tools", keywords: ["Vite", "Figma"] },
  ],
  languages: [
    { language: "Portuguese", fluency: "Native" },
    { language: "Spanish", fluency: "Good" },
  ],
  interests: [{ name: "Climbing" }, { name: "Ceramics", keywords: ["Glazes"] }],
  references: [{ name: "Ines Prata", reference: "Maya is a joy to work with." }],
};

// Kept, as what waits for review has marks on the pages that take a click of their own.
test.beforeEach(async ({ page }) => {
  await claude.call("profile update", { replace: EVERY });
  await page.goto("/profile");
  await keepAll(page);
});

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 720;
const resume = (page: Page) => page.locator(".preview__scroll");
const scrolled = (page: Page) => resume(page).evaluate((element) => element.scrollTop);
const canvases = (page: Page) => page.locator(".sheet canvas");
const sectionLink = (page: Page, name: string) =>
  page
    .getByRole("navigation", { name: /sections$/ })
    .getByRole("link", { name: new RegExp(`^${name}`) });
const openRow = (page: Page) => page.locator(".entry-row--open .entry-row__title");
const tints = (page: Page) => page.locator(".sheet__tint--pointed");

/** Opens an editor, and gives where words are on the pages it prints, as fractions of a page. */
async function openEditor(page: Page, address: string) {
  let pdf = "";
  page.on("response", async (response) => {
    if (!/previewProfile|previewTailored/.test(response.url())) return;
    const body = await response.text().catch(() => "");
    pdf = /JVBERi0[\w+/=]+/.exec(body)?.[0] ?? pdf;
  });
  await page.goto(address);
  await expect(canvases(page).first()).toBeAttached();
  await expect.poll(() => pdf).not.toBe("");
  return async (words: string) => {
    const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const document = await getDocument({ data: new Uint8Array(Buffer.from(pdf, "base64")) })
      .promise;
    for (let number = 1; number <= document.numPages; number++) {
      const printed = await document.getPage(number);
      const [, , width = 1, height = 1] = printed.view;
      for (const item of (await printed.getTextContent()).items) {
        const at = "str" in item ? item.str.indexOf(words) : -1;
        if (at < 0 || !("str" in item)) continue;
        const middle = (at + words.length / 2) / item.str.length;
        return {
          sheet: number - 1,
          x: (item.transform[4] + item.width * middle) / width,
          y: 1 - (item.transform[5] + item.height * 0.3) / height,
        };
      }
    }
    throw new Error(`"${words}" isn't on the page`);
  };
}

type Find = Awaited<ReturnType<typeof openEditor>>;

/** Scrolls words on the page into view, and gives where they are on the screen. */
async function bring(page: Page, find: Find, words: string) {
  const { sheet, x, y } = await find(words);
  return page
    .locator(".sheet")
    .nth(sheet)
    .evaluate(
      (element, place) => {
        const scroller = element.closest(".preview__scroll") as HTMLElement;
        const box = () => element.getBoundingClientRect();
        const view = scroller.getBoundingClientRect();
        scroller.scrollTo({
          top: scroller.scrollTop + box().top + place.y * box().height - view.top - view.height / 2,
          behavior: "instant",
        });
        return {
          x: box().left + place.x * box().width,
          y: box().top + place.y * box().height,
        };
      },
      { x, y }
    );
}

/** Clicks words on the page, and expects the page not to move for it. */
async function clickOn(page: Page, find: Find, words: string) {
  const at = await bring(page, find, words);
  const top = await scrolled(page);
  await page.mouse.click(at.x, at.y);
  return async () => {
    // Longer than the form takes to open, the pages to print again and a smooth scroll to start.
    await page.waitForTimeout(700);
    expect(await scrolled(page)).toBe(top);
  };
}

test("clicking a part of the page opens it in Profile, and the page stays", async ({ page }) => {
  test.skip(isPhone(page), "The resume is beside the editor on wide screens");
  test.slow();
  const find = await openEditor(page, "/profile");
  const pane = page.locator("#pane-title");
  const cases: [words: string, section: string, row?: string, field?: string][] = [
    ["EXPERIENCE", "Experience"],
    ["Fernway Travel", "Experience", "Frontend engineer"],
    ["Mentored four engineers", "Experience", "Senior frontend engineer", "Mentored four"],
    ["Atlantic Institute", "Education", "MSc, Interaction"],
    ["Perception, Typography", "Education", "MSc, Interaction", "Perception, Typography"],
    ["Tidepool", "Projects", "Tidepool"],
    ["Rust, Wasm", "Projects", "Tidepool", "Rust, Wasm"],
    ["Renders a million", "Projects", "Tidepool", "Renders a million"],
    ["Codebar", "Volunteer", "Coach"],
    ["Runs a monthly", "Volunteer", "Coach", "Runs a monthly"],
    ["Speaker of the year", "Awards", "Speaker of the year"],
    ["Accessibility core", "Certifications", "Accessibility core"],
    ["Quiet pages", "Publications", "Quiet pages"],
    ["TypeScript, GLSL", "Skills", "Languages"],
    ["Vite, Figma", "Skills", "Tools"],
    ["Spanish (Good)", "Languages", "Spanish"],
    ["Climbing", "Interests", "Climbing"],
    ["Glazes", "Interests", "Ceramics"],
    ["Ines Prata", "References", "Ines Prata"],
    ["Builds quick and quiet", "Summary", undefined, "Builds quick and quiet"],
    ["maya.fernandes@example.com", "Basics"],
  ];
  for (const [words, section, row, field] of cases) {
    const stays = await clickOn(page, find, words);
    await expect(pane, words).toHaveText(section);
    await expect(sectionLink(page, section)).toHaveAttribute("aria-current", "true");
    if (row) await expect(openRow(page), words).toHaveText(row);
    else await expect(openRow(page), words).toHaveCount(0);
    const focused = page.locator(":focus");
    if (field) await expect(focused, words).toHaveValue(new RegExp(`^${field}`));
    else if (row) await expect(focused, words).toContainText(row);
    else await expect(focused, words).toHaveId("pane-title");
    await expect(focused, words).toBeInViewport();
    await stays();
  }
});

test("clicking a part of the page opens it in Tailor, a bullet ready to reword", async ({
  page,
}) => {
  test.skip(isPhone(page), "The resume is beside the editor on wide screens");
  const { id } = (await claude.call("application create", NORTHWIND)) as { id: string };
  const find = await openEditor(page, `/applications/${id}/tailor?sec=basics`);
  const pane = page.locator("#pane-title");
  const focused = page.locator(":focus");

  for (const [words, section, text] of [
    ["Mentored four engineers", "Experience", "Mentored four engineers"],
    ["Rebuilt the booking flow", "Experience", "Rebuilt the booking flow"],
    ["Perception, Typography", "Education", "Perception, Typography"],
    ["Rust, Wasm", "Projects", "Rust, Wasm"],
    ["Builds quick and quiet", "Summary", "Builds quick and quiet"],
  ] as const) {
    const stays = await clickOn(page, find, words);
    await expect(pane, words).toHaveText(section);
    await expect(focused, words).toHaveClass(/reword__input/);
    await expect(focused, words).toHaveValue(new RegExp(`^${text}`));
    await expect(focused, words).toBeInViewport({ ratio: 0.9 });
    await stays();
  }
  // An entry opens; one with nothing to open has its tick.
  for (const [words, section, row] of [
    ["Cartwheel", "Experience", "Senior frontend engineer"],
    ["Codebar", "Volunteer", "Coach"],
  ] as const) {
    const stays = await clickOn(page, find, words);
    await expect(pane).toHaveText(section);
    await expect(openRow(page)).toHaveText(row);
    await expect(focused).toHaveAttribute("aria-expanded", "true");
    await stays();
  }
  for (const [words, section, name] of [
    ["Vite, Figma", "Skills", "Tools"],
    ["Spanish (Good)", "Languages", "Spanish"],
    ["Speaker of the year", "Awards", "Speaker of the year"],
    ["Accessibility core", "Certifications", "Accessibility core"],
    ["Quiet pages", "Publications", "Quiet pages"],
    ["Climbing", "Interests", "Climbing"],
    ["Ines Prata", "References", "Ines Prata"],
  ] as const) {
    const stays = await clickOn(page, find, words);
    await expect(pane).toHaveText(section);
    await expect(focused).toHaveRole("checkbox");
    await expect(focused).toHaveAccessibleName(name);
    await stays();
  }
  await clickOn(page, find, "maya.fernandes@example.com");
  await expect(pane).toHaveText("Basics");
});

test("pointing at the page tints what a click opens, and a drag opens nothing", async ({
  page,
}) => {
  test.skip(isPhone(page), "There is nothing to point with on a phone");
  const find = await openEditor(page, "/profile");
  const at = await bring(page, find, "Fernway Travel");
  await page.mouse.move(at.x, at.y);
  await expect(tints(page)).toHaveCount(1);
  await expect(page.locator(".sheet[data-opens]").first()).toHaveCSS("cursor", "pointer");
  const entry = await tints(page).boundingBox();
  expect(entry && at.y > entry.y && at.y < entry.y + entry.height).toBe(true);
  // Pressed there and let go elsewhere.
  await page.mouse.down();
  await page.mouse.move(at.x + 40, at.y + 30, { steps: 4 });
  await page.mouse.up();
  await expect(page.locator("#pane-title")).toHaveText("Basics");
  // Bare paper: the margin of the page.
  const sheet = await page.locator(".sheet").first().boundingBox();
  await page.mouse.move((sheet?.x ?? 0) + 4, at.y);
  await expect(tints(page)).toHaveCount(0);
  await page.mouse.click((sheet?.x ?? 0) + 4, at.y);
  await expect(page.locator("#pane-title")).toHaveText("Basics");
});

test("the keyboard does the same from the list, and the pages add nothing to Tab's way", async ({
  page,
}) => {
  test.skip(isPhone(page), "The resume is beside the editor on wide screens");
  const { id } = (await claude.call("application create", NORTHWIND)) as { id: string };
  for (const address of ["/profile", `/applications/${id}/tailor`]) {
    await page.goto(address);
    await expect(canvases(page).first()).toBeVisible();
    const stops = await resume(page).evaluate(
      (element) =>
        [element, ...element.querySelectorAll<HTMLElement>("*")].filter(
          (one) => (one as HTMLElement).tabIndex >= 0
        ).length
    );
    expect(stops).toBe(0);
    // A section with nothing to print leaves the page alone, and has no line.
    await sectionLink(page, "References").focus();
    await page.keyboard.press("Enter");
    await expect(page.locator(".sheet__here")).toBeInViewport();
    await expect.poll(() => scrolled(page)).toBeGreaterThan(0);
  }
  await claude.call("profile update", { replace: { ...EVERY, awards: [] } });
  await page.goto("/profile?sec=references");
  await expect(canvases(page).first()).toBeVisible();
  await expect.poll(() => scrolled(page)).toBeGreaterThan(0);
  const top = await scrolled(page);
  // Nothing is in Awards, so it is under "Add section".
  await page.getByRole("button", { name: "Add section" }).focus();
  await page.keyboard.press("Enter");
  await page.getByRole("menuitem", { name: "Awards" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#pane-title")).toHaveText("Awards");
  await expect(page.locator(".sheet__here")).toHaveCount(0);
  await page.waitForTimeout(500);
  expect(await scrolled(page)).toBe(top);
});

/** Watches every frame for a page without its picture, and for where the pages are scrolled. */
const watch = (page: Page) =>
  page.evaluate(() => {
    const seen = { blank: 0, tops: [] as number[], swaps: 0 };
    let last = document.querySelector(".sheet canvas");
    const look = () => {
      const sheets = [...document.querySelectorAll(".sheet")];
      if (sheets.length === 0 || sheets.some((sheet) => !sheet.querySelector("canvas"))) {
        seen.blank++;
      }
      const top = document.querySelector(".preview__scroll")?.scrollTop ?? -1;
      if (seen.tops.at(-1) !== top) seen.tops.push(top);
      const canvas = document.querySelector(".sheet canvas");
      if (canvas !== last) seen.swaps++;
      last = canvas;
      requestAnimationFrame(look);
    };
    look();
    Object.assign(window, { seen });
  });
type Seen = { blank: number; tops: number[]; swaps: number };
const seen = (page: Page) => page.evaluate(() => (window as unknown as { seen: Seen }).seen);

test("the page redraws in place while the person types, and comes back only if it is out of view", async ({
  page,
}) => {
  test.skip(isPhone(page), "The resume is beside the editor on wide screens");
  const find = await openEditor(page, "/profile");
  await (await clickOn(page, find, "Mentored four engineers"))();
  await watch(page);
  const later = await canvases(page).last().elementHandle();
  await page.keyboard.press("End");
  await page.keyboard.type(" And two.", { delay: 60 });
  await expect.poll(async () => (await seen(page)).swaps).toBeGreaterThan(0);
  await page.waitForTimeout(500);
  const typed = await seen(page);
  expect(typed.blank).toBe(0);
  expect(typed.tops).toHaveLength(1);
  // The last page prints as it did, so it is the same picture.
  expect(await canvases(page).count()).toBeGreaterThan(1);
  expect(await later?.evaluate((canvas) => canvas.isConnected)).toBe(true);

  // Someone else's change doesn't move the page, wherever it is, though the review bar joins it.
  await resume(page).evaluate((element) => element.scrollTo(0, element.scrollHeight));
  const far = await scrolled(page);
  const sheetTop = () =>
    page
      .locator(".sheet")
      .last()
      .evaluate((sheet) => Math.round(sheet.getBoundingClientRect().top));
  const top = await sheetTop();
  const { swaps } = await seen(page);
  await page.locator("#pane-title").focus();
  const { work } = await profileIds(claude);
  await claude.call("profile update", {
    change: [{ id: work("Cartwheel").id, fields: { location: "Porto" } }],
  });
  await expect.poll(async () => (await seen(page)).swaps).toBeGreaterThan(swaps);
  await expect(bar(page)).toBeVisible();
  await page.waitForTimeout(300);
  expect(await sheetTop()).toBe(top);

  // What is typed out of view comes into it.
  await page.locator(".entry-lines__text").first().press("End");
  await page.keyboard.type(" More.");
  await expect.poll(() => scrolled(page)).toBeLessThan(far);
  await expect(page.locator(".sheet__tint").first()).toBeInViewport();
});

test("the whole page shows, never larger than it prints", async ({ page }) => {
  test.skip(isPhone(page), "The widths are set from a desktop project");
  const { id } = (await claude.call("application create", NORTHWIND)) as { id: string };
  for (const width of [1920, 1440, 1024]) {
    await page.setViewportSize({ width, height: 900 });
    for (const address of ["/profile", `/applications/${id}/tailor`, `/applications/${id}`]) {
      await page.goto(address);
      await expect(canvases(page).first()).toBeVisible();
      const faults = await page
        .locator(".sheet")
        .first()
        .evaluate((sheet) => {
          const box = sheet.getBoundingClientRect();
          const room = (
            sheet.closest(".preview__scroll") ?? document.documentElement
          ).getBoundingClientRect();
          const canvas = sheet.querySelector("canvas") as HTMLCanvasElement;
          return [
            box.width > 794.5 && "larger than it prints",
            (box.left < room.left || box.right > room.right) && "cut off at the side",
            Math.abs(box.height / box.width - 297 / 210) > 0.01 && "out of shape",
            canvas.width < box.width && "drawn too small",
          ].filter(Boolean);
        });
      expect(faults, `${address} at ${width}`).toEqual([]);
    }
  }
  await expect(page.getByRole("button", { name: "Whole page" })).toHaveCount(0);
});

test("a tap on the open preview closes it and lands on the form", async ({ page }) => {
  if (!isPhone(page)) await page.setViewportSize({ width: 800, height: 900 });
  await page.goto("/");
  const find = await openEditor(page, "/profile");
  const button = page.locator(".section-editor__fab");
  await button.click();
  const drawer = page.getByRole("dialog", { name: "Preview" });
  await expect(drawer).toBeVisible();
  await expect(canvases(page).first()).toBeVisible();
  // Once it has slid in.
  await page.waitForTimeout(500);
  const at = await bring(page, find, "Rebuilt the booking flow");
  if (isPhone(page)) await page.touchscreen.tap(at.x, at.y);
  else await page.mouse.click(at.x, at.y);
  await expect(drawer).toHaveCount(0);
  await expect(page.locator("#pane-title")).toHaveText("Experience");
  await expect(page.locator(":focus")).toHaveValue(/^Rebuilt the booking flow/);
  await expect(page.locator(":focus")).toBeInViewport({ ratio: 1 });
  await expect(page.locator("[inert]")).toHaveCount(0);
  // Nothing of the preview is left for Back to step through.
  await page.goBack();
  await expect(page).toHaveURL(/\/$/);
});

test("a sent resume shows the same way and opens nothing", async ({ page }) => {
  test.skip(isPhone(page), "The resume is beside the editor on wide screens");
  const { id } = (await claude.call("application create", NORTHWIND)) as { id: string };
  await claude.call("application update", { id, status: "applied" });
  const find = await openEditor(page, `/applications/${id}/tailor`);
  const at = await bring(page, find, "Fernway Travel");
  await page.mouse.move(at.x, at.y);
  await page.mouse.click(at.x, at.y);
  await expect(tints(page)).toHaveCount(0);
  await expect(page.locator("#pane-title")).toHaveText("Job");
  await expect(page.locator(".sheet__here")).toHaveCount(0);
});

test("a click on an application's page opens nothing but its marks", async ({ page }) => {
  const { id } = (await claude.call("application create", NORTHWIND)) as { id: string };
  await page.goto(`/applications/${id}`);
  await expect(canvases(page).first()).toBeVisible();
  await page
    .locator(".sheet")
    .first()
    .click({ position: { x: 150, y: 150 } });
  await expect(page.locator(".sheet__tint")).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`/applications/${id}$`));
});

test("an entry's dates go under its title where the pane is narrow", async ({ page }) => {
  test.skip(isPhone(page), "The widths are set from a desktop project");
  const gap = async (width: number) => {
    await page.setViewportSize({ width, height: 768 });
    const row = page.locator(".entry-row__button").first();
    const [title, dates, all] = await Promise.all([
      row.locator(".entry-row__text").boundingBox(),
      row.locator(".entry-row__when").boundingBox(),
      row.boundingBox(),
    ]);
    if (!title || !dates || !all) throw new Error("No row");
    return { under: dates.y >= title.y + title.height - 1, share: title.width / all.width };
  };
  await page.goto("/profile?sec=work");
  await expect(page.locator(".entry-row__button").first()).toBeVisible();
  const narrow = await gap(1024);
  expect(narrow.under).toBe(true);
  expect(narrow.share).toBeGreaterThan(0.75);
  expect((await gap(1440)).under).toBe(false);
  // Without the resume beside it the pane is wide again.
  expect((await gap(800)).under).toBe(false);
});
