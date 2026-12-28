import { NORTHWIND, PROFILE } from "./agent";
import { expectNotFound, expectStillHeader } from "./frame";
import { claude, expect, test } from "./tailory";

// Playwright hides scrollbars. Here they show, and take room from the page as on Windows and Linux.
// A browser is started with them or without, so these tests are a file of their own.
test.use({ launchOptions: { ignoreDefaultArgs: ["--hide-scrollbars"] } });

test.skip(
  ({ viewport, colorScheme }) => (viewport?.width ?? 0) < 720 || colorScheme === "dark",
  "the header is the same in the dark, and a phone's scrollbars take no room"
);

// The space for one is kept on the page either way, which frame.spec.ts checks there.
test.skip(
  Boolean(process.env.PW_TEST_CONNECT_WS_ENDPOINT),
  "a browser server, as in CI, starts its browsers without scrollbars whatever it is asked"
);

test("nothing in the header moves between pages with scrollbars that take room", async ({
  page,
  pageErrors,
}) => {
  await claude.call("profile update", { replace: PROFILE });
  const { id } = (await claude.call("application create", NORTHWIND)) as { id: string };
  await page.goto(`/applications/${id}`);
  await expect(page.locator(".sheet canvas").first()).toBeVisible();
  const room = () => window.innerWidth - document.documentElement.clientWidth;
  expect(await page.evaluate(room)).toBeGreaterThan(0);

  await expectStillHeader(page, id);
  expectNotFound(pageErrors);
});
