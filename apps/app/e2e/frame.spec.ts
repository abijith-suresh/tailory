import { NORTHWIND, PROFILE } from "./agent";
import { down, expectNotFound, expectStillHeader, open, pagesFor, rounded } from "./frame";
import { claude, expect, type Page, test } from "./tailory";

/**
 * The frame every page shares: the header, then panes that each start with a bar. A name is in one
 * place on every page, nothing in the header moves from one page to the next, and long names fit.
 */

const LONG = {
  company: "Allgemeine Elektricitäts- und Donaudampfschifffahrtsgesellschaft mbH & Co. KG",
  role: "Principal staff frontend platform engineer, design systems and developer experience",
};

const create = async (job: { company: string; role: string }) =>
  ((await claude.call("application create", job)) as { id: string }).id;

const sideways = (page: Page) =>
  page.evaluate(() => {
    const root = document.scrollingElement as Element;
    return root.scrollWidth - root.clientWidth;
  });

let id = "";
test.beforeEach(async () => {
  await claude.call("profile update", { replace: PROFILE });
  id = await create(NORTHWIND);
});

test.describe("in a wide window", () => {
  test.skip(
    ({ viewport, colorScheme }) => (viewport?.width ?? 0) < 720 || colorScheme === "dark",
    "these set their own window, and the dark has the same frame"
  );

  test("the name of every page starts in the same place at the same size", async ({ page }) => {
    for (const width of [1440, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      const names: Record<string, unknown> = {};
      for (const [name, path] of Object.entries(pagesFor(id))) {
        await open(page, path);
        names[name] = await page.locator("main h1").evaluate((title) => {
          const { left, top } = title.getBoundingClientRect();
          return { left, top, size: getComputedStyle(title).fontSize };
        });
      }
      const first = names.applications;
      expect(names).toEqual(Object.fromEntries(Object.keys(names).map((name) => [name, first])));
      // The panes' names are smaller, and level with it.
      const section = await page.locator("#pane-title").evaluate((title) => {
        const { top, bottom } = title.getBoundingClientRect();
        return {
          middle: (top + bottom) / 2,
          size: Number.parseFloat(getComputedStyle(title).fontSize),
        };
      });
      const page1 = await page.locator("main h1").evaluate((title) => {
        const { top, bottom } = title.getBoundingClientRect();
        return {
          middle: (top + bottom) / 2,
          size: Number.parseFloat(getComputedStyle(title).fontSize),
        };
      });
      expect(section.size).toBeLessThan(page1.size);
      expect(section.middle).toBe(page1.middle);
    }
  });

  test("at 1024 px the board fits beside a scrollbar", async ({ page }) => {
    // What is left of 1024 px beside the widest scrollbar, Windows' 17 px. Playwright's takes none.
    await page.setViewportSize({ width: 1007, height: 768 });
    await open(page, "/");
    const board = page.locator(".board");
    await expect(board).toBeVisible();
    expect(await board.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
  });

  // The same with scrollbars that take room is in scrollbars.spec.ts.
  test("nothing in the header moves between pages", async ({ page, pageErrors }) => {
    await expectStillHeader(page, id);
    expectNotFound(pageErrors);
  });

  test("pointing at a tab changes its colour alone, over the whole height of the header", async ({
    page,
  }) => {
    await open(page, "/");
    const tab = page.getByRole("navigation", { name: "Main" }).getByRole("link", {
      name: "Profile",
    });
    const header = (await page.locator(".app-header").boundingBox()) as { height: number };
    const box = (await tab.boundingBox()) as {
      x: number;
      y: number;
      width: number;
      height: number;
    };
    expect(box.y).toBe(0);
    expect(box.height).toBe(header.height);

    const look = () =>
      tab.evaluate((element) => {
        const { color, ...style } = Object.fromEntries(
          ["color", "background-color", "box-shadow", "font-weight", "text-decoration-line"].map(
            (property) => [property, getComputedStyle(element).getPropertyValue(property)]
          )
        );
        const { x, y, width, height } = element.getBoundingClientRect();
        return { color, rest: { ...style, x, y, width, height } };
      });
    const before = await look();
    await page.mouse.move(box.x + 2, 1);
    await expect.poll(async () => (await look()).color).not.toBe(before.color);
    expect((await look()).rest).toEqual(before.rest);
    await page.mouse.click(box.x + 2, 1);
    await expect(page).toHaveURL(/\/profile$/);
  });

  test("the font comes with the page, and nothing in the frame jumps while it loads", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const places = new Set<string>();
      const look = () => {
        const frame = document.querySelectorAll(".app-header a, main h1");
        if (document.querySelector("main h1"))
          places.add(
            [...frame]
              .map((element) => {
                const { x, y, width } = element.getBoundingClientRect();
                return `${element.textContent}: ${Math.round(x)},${Math.round(y)},${Math.round(width)}`;
              })
              .join(" | ")
          );
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
      Object.assign(window, { places });
    });
    for (const path of Object.values(pagesFor(id))) {
      await page.goto(path, { waitUntil: "networkidle" });
      const fonts = await page.evaluate(() =>
        (performance.getEntriesByType("resource") as PerformanceResourceTiming[])
          .filter((entry) => entry.name.endsWith("HankenGrotesk-latin.woff2"))
          .map((entry) => entry.initiatorType)
      );
      // Asked for once, by the page itself and not by the styles.
      expect(fonts).toEqual(["link"]);
      const places = await page.evaluate(() => [
        ...(window as unknown as { places: Set<string> }).places,
      ]);
      expect(places, path).toHaveLength(1);
    }
  });

  test("beside the resume the panes scroll and the window doesn't", async ({ page }) => {
    await claude.call("profile update", { replace: every() });
    for (const size of [
      { width: 1440, height: 900 },
      { width: 1024, height: 500 },
    ]) {
      await page.setViewportSize(size);
      for (const path of [pagesFor(id).profile, pagesFor(id).tailor]) {
        await open(page, path);
        await expect(page.locator(".sheet canvas").first()).toBeVisible();
        expect(await down(page), path).toBe(0);
        // The page's number is in the pane, not past its edge.
        const [number, pane] = await Promise.all([
          page.locator(".sheet__number").first().boundingBox(),
          page.locator(".pane--desk").boundingBox(),
        ]);
        expect((number?.x ?? 0) + (number?.width ?? 0)).toBeLessThanOrEqual(
          (pane?.x ?? 0) + (pane?.width ?? 0)
        );
        // The last section is in reach, and the page's name stays over the list.
        const last = page.locator(".section-editor__nav a").last();
        await last.focus();
        await expect(last).toBeInViewport({ ratio: 1 });
        await expect(page.locator("main h1")).toBeInViewport({ ratio: 1 });
      }
    }
  });
});

/** A profile with something in every section there is, under a long name. */
function every() {
  return {
    ...PROFILE,
    basics: { ...PROFILE.basics, name: LONG.company, label: LONG.role },
    awards: [{ title: LONG.company, awarder: LONG.company, date: "2020-01" }],
    certificates: [{ name: LONG.role, issuer: LONG.company, date: "2020-01" }],
    publications: [{ name: LONG.role, publisher: LONG.company, releaseDate: "2020-01" }],
    interests: [{ name: "Maps", keywords: ["Paper", "Web"] }],
    references: [{ name: LONG.company, reference: LONG.role }],
  };
}

/** Everything in a bar that lies over something else in it, or outside it. */
const faultsInBars = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll("main .bar")].flatMap((bar) => {
      const own = bar.getBoundingClientRect();
      if (own.width === 0 || getComputedStyle(bar).visibility === "hidden") return [];
      const parts = [
        ...bar.querySelectorAll(
          ".bar__title, .bar__detail, button, .bar__actions a, .bar__below a, input"
        ),
      ]
        .map((part) => ({
          name: part.textContent || part.className,
          box: part.getBoundingClientRect(),
        }))
        .filter(({ box }) => box.width > 0);
      return parts.flatMap(({ name, box }, index) => [
        ...(box.left < own.left - 1 || box.right > own.right + 1 || box.bottom > own.bottom + 1
          ? [`${name} is outside its bar`]
          : []),
        ...parts
          .slice(index + 1)
          .filter(
            (other) =>
              box.left < other.box.right - 1 &&
              other.box.left < box.right - 1 &&
              box.top < other.box.bottom - 6 &&
              other.box.top < box.bottom - 6
          )
          .map((other) => `${name} is over ${other.name}`),
      ]);
    })
  );

test("long names and every section there is fit", async ({
  page,
  pageErrors,
  viewport,
  colorScheme,
}) => {
  test.skip(colorScheme === "dark", "the dark has the same frame");
  await claude.call("profile update", { replace: every() });
  const long = await create(LONG);
  const phone = (viewport?.width ?? 0) < 720;
  for (const width of phone ? [390, 320] : [1920, 1440, 1024, 800]) {
    await page.setViewportSize({ width, height: 844 });
    for (const [name, path] of Object.entries({
      ...pagesFor(long),
      references: "/profile?sec=references",
      certificates: "/profile?sec=certificates",
      missing: "/nope",
    })) {
      await open(page, path);
      expect(await sideways(page), `${name} at ${width}`).toBeLessThanOrEqual(0);
      expect(await faultsInBars(page), `${name} at ${width}`).toEqual([]);
      if (name === "tailor" || (name === "application" && !phone)) {
        // Cut short, with the whole of it to point at.
        await expect(page.locator(".bar__text").first()).toHaveAttribute(
          "title",
          `${LONG.company}, ${LONG.role}`
        );
        const bar = await page.locator("main .bar").first().boundingBox();
        expect(bar?.height).toBe(56);
      }
    }
  }
  expectNotFound(pageErrors);
});

test("on a phone nothing scrolls sideways, and the tabs are written out", async ({
  page,
  pageErrors,
  viewport,
}) => {
  test.skip((viewport?.width ?? 0) >= 720, "the phone's frame");
  for (const [name, path] of Object.entries({
    ...pagesFor(id),
    missing: "/nope",
  })) {
    await open(page, path);
    expect(await sideways(page), name).toBe(0);
    const links = page.getByRole("navigation", { name: "Main" }).getByRole("link");
    await expect(links).toHaveText(["Applications", "Profile", ""]);
    for (const [, , width, height] of await rounded(page, ".app-header a")) {
      expect(width).toBeGreaterThanOrEqual(44);
      expect(height).toBeGreaterThanOrEqual(44);
    }
  }
  expectNotFound(pageErrors);
});

test("on a phone the section's bar scrolls away under the page's own", async ({
  page,
  viewport,
}) => {
  test.skip((viewport?.width ?? 0) >= 720, "the phone's frame");
  await open(page, "/profile?sec=work");
  const name = page.locator("main h1");
  const section = page.locator("#pane-title");
  await expect(section).toBeInViewport();
  const top = await name.evaluate((element) => element.getBoundingClientRect().top);
  await page.locator(".entry-row__button").first().click();
  await page.evaluate(() => window.scrollTo(0, 400));
  await expect(section).not.toBeInViewport();
  expect(await name.evaluate((element) => element.getBoundingClientRect().top)).toBe(top);
  // Nothing lies over it.
  const over = await name.evaluate((element) => {
    const { left, top, height } = element.getBoundingClientRect();
    return element.contains(document.elementFromPoint(left + 4, top + height / 2));
  });
  expect(over).toBe(true);
});

test("on a phone with text at twice the size, the tabs and the board are read whole", async ({
  page,
  context,
  viewport,
}) => {
  test.skip((viewport?.width ?? 0) >= 720, "the phone's frame");
  const browser = await context.newCDPSession(page);
  await browser.send("Page.setFontSizes", { fontSizes: { standard: 32 } });
  const long = await create(LONG);
  // With all a status can say.
  const away = await create(NORTHWIND);
  await claude.call("application update", {
    id: away,
    status: "closed",
    outcome: "withdrawn",
    archived: true,
  });
  await claude.call("application update", {
    id,
    nextStep: "Portfolio review with the design systems team",
    nextStepAt: "2030-03-12",
  });
  const paths = { ...pagesFor(long), "put away": `/applications/${away}` };
  for (const width of [390, 360]) {
    await page.setViewportSize({ width, height: 844 });
    for (const [name, path] of Object.entries(paths)) {
      await open(page, path);
      expect(await sideways(page), `${name} at ${width}`).toBe(0);
      expect(await faultsInBars(page), `${name} at ${width}`).toEqual([]);
      const links = page.getByRole("navigation", { name: "Main" }).getByRole("link");
      for (const link of await links.all()) await expect(link).toBeInViewport({ ratio: 1 });
      // Nothing of the tabs is past the edge of their list, which would scroll it.
      const list = page.locator(".app-nav__list");
      expect(
        await list.evaluate((element) => element.scrollWidth - element.clientWidth),
        `${name} at ${width}`
      ).toBeLessThanOrEqual(0);
    }

    await open(page, "/");
    const words = page.locator(".board-card__company, .board-card__role, .board-card__step-text");
    await expect(words.filter({ hasText: "Portfolio review" })).toBeVisible();
    const cut = await words.evaluateAll((elements) =>
      elements
        .filter(
          (element) =>
            element.scrollWidth > element.clientWidth ||
            element.scrollHeight > element.clientHeight + 1
        )
        .map((element) => element.textContent)
    );
    expect(cut, `at ${width}`).toEqual([]);
  }
});
