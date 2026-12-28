import { expect, type Page } from "./tailory";

// Moving through the pages that share the frame, for the tests of it.

export const pagesFor = (id: string) => ({
  applications: "/",
  profile: "/profile?sec=work",
  settings: "/settings",
  application: `/applications/${id}`,
  tailor: `/applications/${id}/tailor`,
});

export const open = async (page: Page, path: string) => {
  await page.goto(path);
  await expect(page.locator("main h1")).toBeVisible();
};

export const rounded = (page: Page, selector: string) =>
  page.locator(selector).evaluateAll((elements) =>
    elements.map((element) => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return [x, y, width, height].map((value) => Math.round(value * 10) / 10);
    })
  );

const HEADER = ".app-header a, .app-header a svg";

/** How far the window can scroll down. */
export const down = (page: Page) =>
  page.evaluate(() => {
    const root = document.scrollingElement as Element;
    return root.scrollHeight - root.clientHeight;
  });

/** The page that isn't there answers 404, which the browser logs. */
export const expectNotFound = (pageErrors: string[]) =>
  expect(pageErrors.splice(0).filter((error) => !error.includes("404"))).toEqual([]);

/** Goes through every page of the app, and expects the header's links in one place on them all. */
export const expectStillHeader = async (page: Page, id: string) => {
  await page.setViewportSize({ width: 1440, height: 800 });
  // Applications is short, an application is long, and in Profile and Tailor the panes scroll.
  const places: Record<string, unknown> = {};
  for (const [name, path] of Object.entries({ ...pagesFor(id), missing: "/nope" })) {
    await open(page, path);
    if (name === "application") {
      await expect(page.locator(".sheet canvas").first()).toBeVisible();
      expect(await down(page)).toBeGreaterThan(0);
    }
    places[name] = await rounded(page, HEADER);
  }
  const first = places.applications;
  expect(places).toEqual(Object.fromEntries(Object.keys(places).map((name) => [name, first])));
  // The mark, two tabs and the gear, and the two pictures among them.
  expect(first).toHaveLength(4 + 2);
};
