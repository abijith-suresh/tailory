import type { Browser, Locator } from "@playwright/test";

import { NORTHWIND, PROFILE } from "./agent";
import { claude, expect, type Page, test } from "./tailory";

/**
 * Movement that shows where you went: the mark under a tab, on a side bar row and in a segmented
 * control slides there, and what a page or section brings fades in. Nothing moves by itself, and
 * nothing waits for it.
 */

let id = "";
test.beforeEach(async () => {
  await claude.call("profile update", { replace: PROFILE });
  id = ((await claude.call("application create", NORTHWIND)) as { id: string }).id;
});

const phone = (page: Page) => (page.viewportSize()?.width ?? 0) < 720;

const nav = (page: Page) => page.getByRole("navigation", { name: "Main" });
const tab = (page: Page, name: string) => nav(page).getByRole("link", { name });
const row = (page: Page, name: string) => page.locator(".section-editor__nav a", { hasText: name });
const option = (page: Page, name: string) => page.locator(".segmented__option", { hasText: name });

/** The mark in a tab, row or option, shown or not. */
const mark = (item: Locator) => item.locator(".here");

const left = async (element: Locator) => ((await element.boundingBox()) as { x: number }).x;

/** The mark is where its item's is, and the item's is the one that shows. */
const expectMarked = async (item: Locator) => {
  await expect(mark(item)).toHaveCSS("opacity", "1");
  await expect.poll(() => mark(item).evaluate((element) => element.getAnimations().length)).toBe(0);
};

/** Stretches the motion, so that a slide or a fade can be looked at part way. */
const slowly = (page: Page) =>
  page.addStyleTag({ content: ":root { --duration-enter: 60s; --duration-fade: 60s; }" });

/** Notes every animation a script starts, from before the page's own run. */
const watch = (page: Page) =>
  page.addInitScript(() => {
    const seen: { on: string; moves: boolean; ms: number }[] = [];
    Object.assign(window, { seen });
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (keyframes, options) {
      const frames = (Array.isArray(keyframes) ? keyframes : []) as Keyframe[];
      seen.push({
        on: this.getAttribute("class") ?? this.tagName,
        moves: frames.some((frame) => "translate" in frame),
        ms: typeof options === "number" ? options : Number(options?.duration),
      });
      return animate.call(this, keyframes, options);
    };
  });
const seen = (page: Page) =>
  page.evaluate(
    () => (window as unknown as { seen: { on: string; moves: boolean; ms: number }[] }).seen
  );
const forget = (page: Page) =>
  page.evaluate(() => {
    (window as unknown as { seen: unknown[] }).seen.length = 0;
  });
const marks = async (page: Page) => (await seen(page)).filter(({ on }) => on === "here");
const fades = async (page: Page) => (await seen(page)).filter(({ on }) => on !== "here");

/** Part way between two places, and at neither. */
const expectBetween = async (element: Locator, from: number, to: number) => {
  await expect.poll(() => left(element)).not.toBeCloseTo(from, 0);
  const now = await left(element);
  expect(now).toBeGreaterThan(Math.min(from, to));
  expect(now).toBeLessThan(Math.max(from, to));
};

test("the line under the tabs slides, and a second click carries on from where it is", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator(".board")).toBeVisible();
  const start = await left(mark(tab(page, "Applications")));
  const end = await left(mark(tab(page, "Profile")));
  await slowly(page);
  await tab(page, "Profile").click();
  await expectBetween(mark(tab(page, "Profile")), start, end);

  // Back the other way, mid-slide: it sets off from where it was, not from the tab it was going to.
  const reached = await left(mark(tab(page, "Profile")));
  await tab(page, "Applications").click();
  await expect(page).toHaveURL(/\/$/);
  const after = await left(mark(tab(page, "Applications")));
  expect(Math.abs(after - reached)).toBeLessThan((end - start) / 4);
});

test("two clicks 70 ms apart end on the second page, with the mark under it", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".board")).toBeVisible();
  await tab(page, "Profile").click();
  await page.waitForTimeout(70);
  await tab(page, "Applications").click();
  await page.waitForTimeout(70);
  await tab(page, "Profile").click();
  await page.waitForTimeout(70);
  await tab(page, "Settings").click();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
  await expectMarked(tab(page, "Settings"));
  await expect(mark(tab(page, "Profile"))).toHaveCSS("opacity", "0");
});

test("the line doesn't cross the window to the gear: it fades from one to the other", async ({
  page,
}) => {
  await watch(page);
  await page.goto("/profile");
  await expect(page.locator("main h1")).toBeVisible();
  await forget(page);
  await tab(page, "Settings").click();
  await expectMarked(tab(page, "Settings"));
  expect(await marks(page)).toEqual([
    { on: "here", moves: false, ms: 150 },
    { on: "here", moves: false, ms: 150 },
  ]);
  // And back.
  await forget(page);
  await tab(page, "Profile").click();
  await expectMarked(tab(page, "Profile"));
  expect((await marks(page)).map(({ moves }) => moves)).toEqual([false, false]);
});

test("the side bar's mark slides to a row, and back on Back", async ({ page }) => {
  await watch(page);
  await page.goto("/profile");
  await expect(row(page, "Basics")).toBeVisible();
  await forget(page);
  await row(page, "Experience").press("Enter");
  await expectMarked(row(page, "Experience"));
  expect(await marks(page)).toEqual([{ on: "here", moves: true, ms: 220 }]);

  await tab(page, "Applications").click();
  await expect(page.locator(".board")).toBeVisible();
  await page.goBack();
  await expectMarked(row(page, "Experience"));
  await forget(page);
  await row(page, "Skills").click();
  await expectMarked(row(page, "Skills"));
  expect((await marks(page)).map(({ moves }) => moves)).toEqual([true]);
});

test("a click on a row the mark is passing over goes to that row", async ({ page }) => {
  test.skip(phone(page), "on a phone the rows are chips that scroll");
  await page.goto("/profile");
  await expect(row(page, "Basics")).toBeVisible();
  await slowly(page);
  await row(page, "Languages").click();
  // The mark has only just left Basics, so it lies over the rows next to it.
  await row(page, "Summary").click();
  await expect(page).toHaveURL(/sec=summary/);
});

test("a segmented control's mark slides on a click and on the arrow keys", async ({ page }) => {
  await watch(page);
  await page.goto("/settings");
  await expectMarked(option(page, "System"));
  const start = await left(mark(option(page, "System")));
  const end = await left(mark(option(page, "Light")));
  await forget(page);
  await option(page, "Light").click();
  await expectMarked(option(page, "Light"));
  expect(await marks(page)).toEqual([{ on: "here", moves: true, ms: 220 }]);

  await slowly(page);
  await page.getByRole("radio", { name: "Light" }).press("ArrowLeft");
  await expectBetween(mark(option(page, "System")), end, start);
});

test("a saved theme is marked from the start, and nothing moves as the page loads", async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem("tailory-theme", "dark"));
  await watch(page);
  const scripts = Promise.withResolvers<void>();
  await page.route("**/*.js", async (route) => {
    await scripts.promise;
    await route.continue();
  });
  await page.goto("/settings", { waitUntil: "commit" });
  // Before any of the app's scripts.
  await expect(mark(option(page, "Dark"))).toHaveCSS("opacity", "1");
  scripts.resolve();
  await page.waitForLoadState("networkidle");
  await expect(mark(option(page, "Dark"))).toHaveCSS("opacity", "1");
  await expect(page.getByRole("radio", { name: "Dark" })).toBeChecked();
  expect(await seen(page)).toEqual([]);
});

test("nothing moves on load, when the font arrives, on resize or with the theme", async ({
  page,
}) => {
  await watch(page);
  const font = Promise.withResolvers<void>();
  await page.route("**/*.woff2", async (route) => {
    await font.promise;
    await route.continue();
  });
  for (const path of ["/", "/profile?sec=skills", "/settings", `/applications/${id}/tailor`]) {
    await page.goto(path, { waitUntil: "domcontentloaded" });
    await expect(page.locator("main h1")).toBeVisible();
    await page.waitForTimeout(300);
    font.resolve();
    await page.evaluate(() => document.fonts.ready);
    const { width, height } = page.viewportSize() as { width: number; height: number };
    await page.setViewportSize({ width: width - 40, height });
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ colorScheme: "dark" });
    await page.emulateMedia({ colorScheme: "light" });
    await page.waitForTimeout(300);
    expect(await seen(page), path).toEqual([]);
  }
});

test("the server's HTML marks where you are, without any script", async ({ browser, baseURL }) => {
  const context = await (browser as Browser).newContext({ baseURL, javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto("/profile?sec=skills");
  await expect(mark(tab(page, "Profile"))).toHaveCSS("opacity", "1");
  await expect(mark(tab(page, "Applications"))).toHaveCSS("opacity", "0");
  await expect(mark(row(page, "Skills"))).toHaveCSS("opacity", "1");
  await page.goto("/settings");
  await expect(mark(tab(page, "Settings"))).toHaveCSS("opacity", "1");
  await expect(mark(option(page, "System"))).toHaveCSS("opacity", "1");
  await context.close();
});

test("what a page or section brings fades in, and the bars don't", async ({ page }) => {
  await watch(page);
  await page.goto("/profile");
  await expect(row(page, "Basics")).toBeVisible();
  expect(await seen(page)).toEqual([]);

  // A section: its form, and not the list or the bars.
  await forget(page);
  await row(page, "Experience").click();
  await expect.poll(() => fades(page)).toEqual([{ on: "pane-body", moves: false, ms: 150 }]);

  // A page: all it brings under its bars.
  for (const [go, brings] of [
    [() => tab(page, "Applications").click(), ["board"]],
    [() => page.locator(".board-card__link").first().click(), ["pane-body", "pane-body job"]],
    [() => tab(page, "Settings").click(), ["pane-body settings"]],
    [() => tab(page, "Profile").click(), ["sidenav section-editor__nav", "pane-body"]],
  ] as const) {
    await forget(page);
    await go();
    await expect.poll(async () => (await fades(page)).map(({ on }) => on)).toEqual(brings);
  }
  await expect(page.locator("main .pane-body").first()).toHaveCSS("opacity", "1");
});

test("no page is empty on the way, and a resume seen before is there at once", async ({ page }) => {
  await page.goto("/profile");
  // On a phone the resume is drawn in the closed drawer.
  await expect(page.locator(".sheet canvas").first()).toBeAttached();
  await tab(page, "Applications").click();
  await expect(page.locator(".board")).toBeVisible();
  // Every painted frame from here on: whether there is something to see, and no blank sheet.
  await page.evaluate(() => {
    const blank: string[] = [];
    let left = 90;
    const opacityOf = (element: Element) => {
      let opacity = 1;
      for (let at: Element | null = element; at; at = at.parentElement) {
        opacity *= Number(getComputedStyle(at).opacity);
      }
      return opacity;
    };
    const look = () => {
      const main = document.getElementById("main") as HTMLElement;
      const shown = [...main.querySelectorAll(".pane-body, .board")].some(
        (body) => body.children.length > 0 && opacityOf(body) >= 0.35
      );
      if (!shown) blank.push("nothing under the bars");
      if (main.querySelector(".sheet--empty")) blank.push("a blank sheet");
      if (--left > 0) requestAnimationFrame(look);
      else Object.assign(window, { blank });
    };
    look();
  });
  await tab(page, "Profile").click();
  await page.waitForFunction(() => "blank" in window);
  expect(await page.evaluate(() => (window as unknown as { blank: string[] }).blank)).toEqual([]);
});

test("new content takes clicks and focus while it is still coming in", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".board")).toBeVisible();
  await slowly(page);
  await tab(page, "Profile").click();
  const body = page.locator(".pane--main .pane-body");
  await expect
    .poll(async () => Number(await body.evaluate((e) => getComputedStyle(e).opacity)))
    .toBeLessThan(0.5);
  const name = page.getByLabel("Name", { exact: true });
  await name.click();
  await expect(name).toBeFocused();
});

const sliding = (element: Locator) => element.evaluate((here) => here.getAnimations().length);

test("a change from an agent fades nothing, and leaves a slide on its way", async ({ page }) => {
  await watch(page);
  await page.goto("/profile");
  await expect(row(page, "Basics")).toBeVisible();
  await slowly(page);
  await row(page, "Experience").click();
  await expect(page.getByText(PROFILE.work[0].name, { exact: true })).toBeVisible();
  await forget(page);
  await claude.call("profile update", {
    replace: { ...PROFILE, work: PROFILE.work.slice(1) },
  });
  await expect(page.getByText(PROFILE.work[0].name, { exact: true })).toHaveCount(0);
  expect(await seen(page)).toEqual([]);
  expect(await sliding(mark(row(page, "Experience")))).toBe(1);
});

test("a page target's mark stays on its way while the page saves it", async ({ page }) => {
  await page.goto(`/applications/${id}`);
  await expect(page.locator(".sheet canvas").first()).toBeVisible();
  const read = () =>
    page.waitForResponse((response) => response.url().includes("getApplicationPageView"));
  // A target to slide from: a new application has none.
  const first = read();
  await option(page, "1").click();
  await first;
  await slowly(page);
  const reread = read();
  await option(page, "2").click();
  await reread;
  await expect(page.getByRole("radio", { name: "2", exact: true })).toBeChecked();
  expect(await sliding(mark(option(page, "2")))).toBe(1);
});

test("with less motion asked for, nothing travels", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await watch(page);
  await page.goto("/profile");
  await expect(row(page, "Basics")).toBeVisible();
  await row(page, "Experience").click();
  await expectMarked(row(page, "Experience"));
  await tab(page, "Applications").click();
  await expectMarked(tab(page, "Applications"));
  await tab(page, "Settings").click();
  await expectMarked(tab(page, "Settings"));
  await option(page, "Light").click();
  await expectMarked(option(page, "Light"));
  const all = await seen(page);
  expect(all.length).toBeGreaterThan(0);
  expect(all.filter(({ moves, ms }) => moves || ms > 120)).toEqual([]);
});

test("on a phone the mark and its chip are in view, after Back too", async ({ page }) => {
  test.skip(!phone(page), "the phone's strip of sections");
  await page.goto("/profile");
  await row(page, "Languages").click();
  await expectMarked(row(page, "Languages"));
  await expect(row(page, "Languages")).toBeInViewport({ ratio: 1 });
  await tab(page, "Applications").click();
  await expect(page.locator(".board")).toBeVisible();
  await page.goBack();
  await expect(row(page, "Languages")).toBeInViewport({ ratio: 1 });
  await expectMarked(row(page, "Languages"));
});
