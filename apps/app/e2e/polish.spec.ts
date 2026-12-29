import { join } from "node:path";
import { connectAgent, setProfile } from "./agent";
import { openImport } from "./helpers";
import { expect, type Page, test } from "./test";

/** Small things a new user met: what a field makes of what is typed, and what shows. */

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 720;

test.beforeAll(async ({ baseURL }) => setProfile(await connectAgent(baseURL as string)));

test.beforeEach(async ({ page }) => {
  await page.goto("/profile");
  await openImport(page);
  const dialog = page.getByRole("dialog", { name: "Import a resume" });
  await dialog
    .locator('input[type="file"]')
    .setInputFiles(join(import.meta.dirname, "fixtures", "maya.json"));
  await dialog.getByRole("button", { name: "Replace my profile" }).click();
  await expect(dialog).toBeHidden();
  await page.locator(".toast").getByRole("button", { name: "Dismiss" }).click();
  await page.goto("/profile?sec=basics");
});

/** Whether all of a field's text shows. */
const whole = (field: ReturnType<Page["getByLabel"]>) =>
  field.evaluate((input) => input.scrollWidth <= input.clientWidth);

test("a city typed with its country is split, once it is left", async ({ page }) => {
  const city = page.getByLabel("City");
  await city.fill("Porto, Portugal");
  await expect(city).toHaveValue("Porto, Portugal");
  await city.press("Tab");
  await expect(city).toHaveValue("Porto");
  await expect(page.getByRole("combobox", { name: "Country" })).toHaveValue(/Portugal/);

  await city.fill("Madrid, Spain");
  await city.press("Tab");
  await expect(page.getByRole("combobox", { name: "Country" })).toHaveValue(/Spain/);

  // A region stays where it was written.
  await city.fill("Portland, OR");
  await city.press("Tab");
  await expect(city).toHaveValue("Portland, OR");
});

test("a link typed without https:// gets it once it is left", async ({ page }) => {
  const website = page.getByLabel("Website");
  await website.fill("maya.example/work");
  await expect(website).toHaveValue("maya.example/work");
  await website.press("Tab");
  await expect(website).toHaveValue("https://maya.example/work");

  await page.goto("/");
  await page.getByRole("button", { name: "New application" }).first().click();
  const form = page.getByRole("dialog", { name: "New application" });
  await form.getByLabel("Company").fill("Harbor Maps");
  await form.getByLabel("Role").fill("Staff engineer");
  const posting = form.getByLabel(/Posting link/);
  await posting.fill("harbormaps.example/jobs/12");
  // Enter sends the form from the field, without leaving it.
  await posting.press("Enter");
  await page.waitForURL(/\/applications\/[^/]+$/);
  const application = new URL(page.url()).pathname;
  if (isPhone(page)) await page.locator(".posting-link").scrollIntoViewIfNeeded();
  await expect(page.locator(".posting-link")).toHaveAttribute(
    "href",
    "https://harbormaps.example/jobs/12"
  );

  // In Tailor it saves as it is typed, and the field is left alone until it is left.
  await page.goto(`${application}/tailor?sec=job`);
  const link = page.getByLabel("Posting link");
  const saved = page.waitForResponse((r) => r.url().includes("changeApplication") && r.ok());
  await link.fill("harbormaps.example/jobs/13");
  await saved;
  await page.waitForTimeout(500);
  await expect(link).toHaveValue("harbormaps.example/jobs/13");
  await link.press("Tab");
  await expect(link).toHaveValue("https://harbormaps.example/jobs/13");
  await page.reload();
  await expect(link).toHaveValue("https://harbormaps.example/jobs/13");
});

test("an email address and a job title show whole", async ({ page }) => {
  expect(await whole(page.getByLabel("Email"))).toBe(true);
  await page.goto("/profile?sec=work");
  await page.getByRole("button", { name: /Senior frontend engineer/ }).click();
  const role = page.locator("#i-position");
  await role.fill("Senior Backend Platform Developer");
  expect(await whole(role)).toBe(true);
});

test("the profile's menu downloads its PDF, with what was just typed", async ({ page }) => {
  await page.getByLabel("Headline").fill("Payments engineer");
  await page.locator(".pane--side").getByRole("button", { name: "More", exact: true }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "Download PDF" }).click();
  expect((await download).suggestedFilename()).toBe("maya-fernandes.pdf");
});

test("a pane's heading is not said again by a label under it", async ({ page }) => {
  await page.goto("/profile?sec=summary");
  await expect(page.getByRole("textbox", { name: "Summary" })).toBeVisible();
  await expect(page.locator(".pane--main .field__head")).toHaveCount(0);
});

test("on a phone an opened entry keeps its title in view", async ({ page }) => {
  test.skip(!isPhone(page), "Phones only");
  await page.goto("/profile?sec=work");
  await page.getByRole("button", { name: /Senior frontend engineer/ }).click();
  await expect(page.locator(".entry-lines__line").first()).toBeAttached();
  // The next one opens as this one, above it, closes.
  const next = page.locator("button.entry-row__button", { hasText: "Fernway" });
  await next.scrollIntoViewIfNeeded();
  await next.click();
  await expect(next).toHaveAttribute("aria-expanded", "true");
  const covered = () =>
    next.locator(".entry-row__title").evaluate((title) => {
      const box = title.getBoundingClientRect();
      const at = document.elementFromPoint(box.x + 2, box.y + box.height / 2);
      return !title.closest("button")?.contains(at);
    });
  await page.waitForTimeout(300);
  expect(await covered()).toBe(false);
});
