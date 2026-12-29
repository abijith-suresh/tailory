import { fillProfile } from "./helpers";
import { expect, type Page, test } from "./test";

// What the scale changes for the person. src/styles/styles.test.ts holds the stylesheets to it.

test.beforeEach(({ viewport }) => {
  test.skip((viewport?.width ?? 0) < 720, "these set their own window and pointer");
});

const height = async (page: Page) => {
  await page.goto("/settings");
  const button = page.getByRole("button", { name: "Erase all data…" });
  return (await button.boundingBox())?.height;
};

test("controls are 36px with a mouse, and 44px in a narrow window", async ({ page }) => {
  expect(await height(page)).toBe(36);
  // Wider than a phone held upright, but under 45rem, where the phone layout starts.
  await page.setViewportSize({ width: 700, height: 900 });
  expect(await height(page)).toBe(44);
});

test.describe("on a wide touch screen", () => {
  test.use({ hasTouch: true, isMobile: true });
  test("controls are 44px", async ({ page }) => {
    expect(await height(page)).toBe(44);
  });
});

test("the small text on the selected side bar row reads at 4.5:1", async ({ page }) => {
  await fillProfile(page, "Scale Check");
  await page.goto("/profile?sec=work");
  await page.getByRole("button", { name: "Add role" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Add role" });
  await dialog.getByLabel("Role", { exact: true }).fill("Engineer");
  await dialog.getByLabel("Company", { exact: true }).fill("Cartwheel");
  await dialog.getByRole("button", { name: /^Start/ }).click();
  await page.getByRole("button", { name: /^January / }).click();
  await dialog.getByRole("button", { name: "Add role" }).click();
  await expect(dialog).toBeHidden();

  // The note a row has in Tailor: what is left out of it.
  await page.goto("/");
  await page.getByRole("button", { name: "New application" }).first().click();
  const form = page.getByRole("dialog", { name: "New application" });
  await form.getByLabel("Company").fill("Scale Works");
  await form.getByLabel("Role").fill("Engineer");
  await form.getByRole("button", { name: "Create application" }).click();
  await page.waitForURL(/\/applications\/[^/]+$/);
  await page.goto(`${new URL(page.url()).pathname}/tailor?sec=work`);
  await page
    .getByRole("checkbox", { name: /Engineer/ })
    .first()
    .uncheck();
  const note = page.locator('.sidenav__link[aria-current="true"] .sidenav__note');
  await expect(note).toBeVisible();

  const contrast = await note.evaluate((text) => {
    const paint = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    if (!paint) throw new Error("no canvas");
    // Every background behind the text, painted from the page up, then the text over it.
    const behind: string[] = [];
    for (let node: Element | null = text; node; node = node.parentElement) {
      behind.unshift(getComputedStyle(node).backgroundColor);
    }
    const luminance = (colours: string[]) => {
      paint.clearRect(0, 0, 1, 1);
      for (const colour of colours) {
        paint.fillStyle = colour;
        paint.fillRect(0, 0, 1, 1);
      }
      const [r = 0, g = 0, b = 0] = [...paint.getImageData(0, 0, 1, 1).data].map((byte) => {
        const part = byte / 255;
        return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const [light = 0, dark = 0] = [
      luminance(behind),
      luminance([...behind, getComputedStyle(text).color]),
    ].sort((a, b) => b - a);
    return (light + 0.05) / (dark + 0.05);
  });
  expect(contrast).toBeGreaterThanOrEqual(4.5);
});
