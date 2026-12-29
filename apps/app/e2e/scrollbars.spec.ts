import { NORTHWIND, PROFILE } from "./agent";
import { expectNotFound, expectStillHeader } from "./frame";
import { claude, expect, test } from "./tailory";

// Playwright hides scrollbars. Here they show, and take room from the page as on Windows and Linux.
// A browser is started with them or without, so these tests are a file of their own.
test.use({ launchOptions: { ignoreDefaultArgs: ["--hide-scrollbars"] } });

test.skip(({ viewport }) => (viewport?.width ?? 0) < 720, "a phone's scrollbars take no room");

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

test("the header's line runs to the edge of the window, and what ends a page stays put", async ({
  page,
}) => {
  await claude.call("profile update", { replace: PROFILE });
  const { id } = (await claude.call("application create", NORTHWIND)) as { id: string };
  const room = () => window.innerWidth - document.documentElement.clientWidth;
  const endOf = async (selector: string) => {
    const box = await page.locator(selector).first().boundingBox();
    return (box?.x ?? 0) + (box?.width ?? 0);
  };

  // The board is short, so no scrollbar stands where the line would end.
  await page.setViewportSize({ width: 1440, height: 800 });
  await page.goto("/");
  await expect(page.locator(".board")).toBeVisible();
  expect(await page.evaluate(room)).toBe(0);
  const shot = await page.screenshot({ clip: { x: 0, y: 56, width: 1440, height: 1 } });
  const [middle, end] = await page.evaluate(async (data) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = 1;
    const context = canvas.getContext("2d") as CanvasRenderingContext2D;
    context.drawImage(image, 0, 0);
    return [720, 1439].map((x) => context.getImageData(x, 0, 1, 1).data.join());
  }, shot.toString("base64"));
  expect(end).toBe(middle);
  const still = await endOf("main .bar__actions");

  // An application is long: the scrollbar comes, into the room that was kept for it.
  await page.goto(`/applications/${id}`);
  await expect(page.locator(".sheet canvas").first()).toBeVisible();
  expect(await page.evaluate(room)).toBeGreaterThan(0);
  // The job is what is at the end of it, with a scrollbar of its own or without.
  for (const height of [500, 1200]) {
    await page.setViewportSize({ width: 1440, height });
    expect(await endOf(".pane--aside textarea"), `${height} px high`).toBeCloseTo(still, 0);
  }
});
