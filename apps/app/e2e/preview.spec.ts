import type { Locator } from "@playwright/test";

import { ensureProfile, NORTHWIND, profileIds } from "./agent";
import { claude, expect, type Page, test } from "./tailory";

/** The preview beside Profile and Tailor shows what the person is working on. */

test.beforeEach(() => ensureProfile(claude));

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 720;
const canvases = (page: Page) => page.locator(".preview__page canvas");
const preview = (page: Page) => page.locator(".preview__scroll");
const sectionLink = (page: Page, name: string) =>
  page
    .getByRole("navigation", { name: /sections$/ })
    .getByRole("link", { name: new RegExp(`^${name}`) });

/** What is drawn on the preview's pages, short enough to compare. */
const drawn = (page: Page) =>
  canvases(page).evaluateAll((pages) =>
    pages.map((canvas) => {
      let hash = 0;
      for (const char of (canvas as HTMLCanvasElement).toDataURL()) {
        hash = (Math.imul(hash, 31) + char.charCodeAt(0)) | 0;
      }
      return hash;
    })
  );

const scrollTo = (element: Locator, top: number) =>
  element.evaluate((node, at) => node.scrollTo({ top: at, behavior: "instant" }), top);
const scrolled = (element: Locator) => element.evaluate((node) => node.scrollTop);
/** Where a smooth scroll comes to rest. */
const rested = async (element: Locator) => {
  let last = -1;
  await expect
    .poll(
      async () => {
        const before = last;
        last = await scrolled(element);
        return last - before;
      },
      { intervals: [150] }
    )
    .toBe(0);
  return last;
};

test("an agent's changes to the profile are on the printed page without a reload", async ({
  page,
  context,
}) => {
  test.skip(isPhone(page), "The preview is beside the editor on wide screens");
  await page.goto("/profile");
  await expect(canvases(page)).not.toHaveCount(0);

  /** What a page opened now draws: the printed page as it should be. */
  const printedAfresh = async () => {
    const fresh = await context.newPage();
    await fresh.goto("/profile");
    await expect(canvases(fresh)).not.toHaveCount(0);
    const pages = await drawn(fresh);
    await fresh.close();
    return pages;
  };

  let last = await printedAfresh();
  const shows = async () => {
    const next = await printedAfresh();
    expect(next).not.toEqual(last);
    await expect.poll(() => drawn(page)).toEqual(next);
    last = next;
  };

  const { work } = await profileIds(claude);
  const added = (await claude.call("profile update", {
    add: [{ section: "work", entry: { name: "Harbour Labs", position: "Frontend lead" } }],
  })) as { newIds: string[] };
  await shows();

  await claude.call("profile update", {
    change: [{ id: work("Cartwheel").id, fields: { position: "Principal engineer" } }],
  });
  await shows();

  await claude.call("profile update", { remove: added.newIds });
  await shows();

  // Several in a row, faster than the page asks for them.
  for (const position of ["Staff engineer", "Engineering lead", "Head of web"]) {
    await claude.call("profile update", {
      change: [{ id: work("Cartwheel").id, fields: { position } }],
    });
  }
  await shows();
});

test("an agent's changes to an application are on Tailor's page without a reload", async ({
  page,
  context,
}) => {
  test.skip(isPhone(page), "The preview is beside the editor on wide screens");
  const { id } = (await claude.call("application create", NORTHWIND)) as { id: string };
  await page.goto(`/applications/${id}/tailor`);
  await expect(canvases(page)).not.toHaveCount(0);

  const printedAfresh = async () => {
    const fresh = await context.newPage();
    await fresh.goto(`/applications/${id}/tailor`);
    await expect(canvases(fresh)).not.toHaveCount(0);
    const pages = await drawn(fresh);
    await fresh.close();
    return pages;
  };

  const before = await printedAfresh();
  const { work } = await profileIds(claude);
  await claude.call("application tailor", { id, exclude: [work("Cartwheel").id] });
  const next = await printedAfresh();
  expect(next).not.toEqual(before);
  await expect.poll(() => drawn(page)).toEqual(next);
});

/** Scrolls the preview to its top, then expects selecting the open section to bring it back. */
async function selectAgain(page: Page, name: string) {
  await expect(canvases(page)).not.toHaveCount(0);
  await expect.poll(() => scrolled(preview(page))).toBeGreaterThan(100);
  const start = await rested(preview(page));
  await scrollTo(preview(page), 0);
  await sectionLink(page, name).click();
  await expect.poll(async () => Math.abs((await scrolled(preview(page))) - start)).toBeLessThan(2);
}

test("selecting the open section again takes the form and the page to its start", async ({
  page,
}) => {
  test.skip(isPhone(page), "The preview is beside the editor on wide screens");
  await page.setViewportSize({ width: 1280, height: 720 });
  const form = page.locator(".section-editor__main");

  await page.goto("/profile");
  await sectionLink(page, "Education").click();
  await selectAgain(page, "Education");

  await sectionLink(page, "Basics").click();
  await expect.poll(() => scrolled(preview(page))).toBeLessThan(2);
  await scrollTo(preview(page), 9999);
  await scrollTo(form, 9999);
  expect(await scrolled(form)).toBeGreaterThan(0);
  await sectionLink(page, "Basics").click();
  await expect.poll(() => scrolled(form)).toBe(0);
  await expect.poll(() => scrolled(preview(page))).toBeLessThan(2);

  const { id } = (await claude.call("application create", NORTHWIND)) as { id: string };
  await page.goto(`/applications/${id}/tailor?sec=work`);
  await sectionLink(page, "Education").click();
  await selectAgain(page, "Education");
});

test("Profile and Tailor scroll their panes, never the window behind them", async ({ page }) => {
  test.skip(isPhone(page), "Phones scroll the window");
  const { id } = (await claude.call("application create", NORTHWIND)) as { id: string };
  const past = () =>
    page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
  for (const size of [
    { width: 1280, height: 720 },
    { width: 1024, height: 768 },
  ]) {
    await page.setViewportSize(size);
    for (const address of ["/profile", `/applications/${id}/tailor`]) {
      await page.goto(address);
      await expect(canvases(page)).not.toHaveCount(0);
      const links = page.getByRole("navigation", { name: /sections$/ }).getByRole("link");
      for (const link of await links.all()) {
        await link.click();
        await expect(link).toHaveAttribute("aria-current", "true");
        await expect.poll(past, `${address} ${await link.textContent()} at ${size.width}`).toBe(0);
      }
    }
  }
});

test("on a phone, selecting the open section again goes back to the top", async ({ page }) => {
  test.skip(!isPhone(page), "Phones only");
  await page.goto("/profile");
  await expect(page.locator(".section-editor__fab")).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 9999));
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  await sectionLink(page, "Basics").click();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
});

test("on a phone, Back closes the open preview and a second Back leaves", async ({ page }) => {
  test.skip(!isPhone(page), "Phones only");
  await page.goto("/");
  await page.getByRole("link", { name: "Profile", exact: true }).click();
  const button = page.locator(".section-editor__fab");
  const drawer = page.getByRole("dialog", { name: "Preview" });
  // The page comes in after the click: it can't be scrolled before.
  await expect(button).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 200));
  await button.click();
  await expect(drawer).toBeVisible();

  await page.goBack();
  await expect(drawer).toHaveCount(0);
  await expect(page).toHaveURL(/\/profile$/);
  await expect(button).toBeFocused();
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);

  // Closed by its own button, it leaves nothing for Back to step through.
  await button.click();
  await page.getByRole("button", { name: "Close preview" }).click();
  await expect(drawer).toHaveCount(0);
  await page.goBack();
  await expect(page).toHaveURL(/\/$/);
});
