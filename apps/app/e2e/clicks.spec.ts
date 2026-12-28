import { join } from "node:path";

import { ensureProfile, NORTHWIND } from "./agent";
import { claude, expect, type Page, test } from "./tailory";

/** Clicks, searches and undo do what they look like. */

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 720;
const toast = (page: Page) => page.locator(".toast:not([data-leaving])");
const card = (page: Page, company: string) =>
  page.locator(".board-card").filter({ has: page.getByRole("link", { name: company }) });
const column = (page: Page, status: string) => page.locator(`[data-column="${status}"]`);

const create = async (company: string) => {
  const made = await claude.call("application create", { company, role: "Engineer" });
  return (made as { id: string }).id;
};

test("in Tailor only the checkbox leaves an entry out, whatever the section", async ({ page }) => {
  await ensureProfile(claude);
  const { id } = (await claude.call("application create", NORTHWIND)) as { id: string };
  await page.goto(`/applications/${id}/tailor`);
  const sections = page.getByRole("navigation", { name: "Application sections" });
  for (const [section, entry] of [
    ["Skills", "Frameworks"],
    ["Languages", "Portuguese"],
    ["Education", "BSc"],
  ]) {
    await sections.getByRole("link", { name: new RegExp(`^${section}`) }).click();
    const row = page.locator(".tailor-row", { hasText: entry });
    const tick = row.getByRole("checkbox");
    await row.locator(".entry-row__title").click();
    await expect(tick, `${section}, the row`).toBeChecked();
    await tick.click();
    await expect(tick, `${section}, the checkbox`).not.toBeChecked();
  }
});

test("a search finds archived applications and says they are archived", async ({ page }) => {
  await ensureProfile(claude);
  await create("Lumen");
  await claude.call("application update", { id: await create("Harbour Bank"), archived: true });
  await page.goto("/");
  await expect(card(page, "Lumen")).toBeVisible();
  await expect(card(page, "Harbour Bank")).toHaveCount(0);

  const search = page.getByRole("searchbox", { name: "Search applications" });
  await search.pressSequentially("harbour");
  await expect(card(page, "Harbour Bank").locator(".tag")).toHaveText("Archived");
  await expect(card(page, "Lumen")).toHaveCount(0);
  await search.press("Escape");
  await expect(card(page, "Harbour Bank")).toHaveCount(0);
});

/** A PDF whose text leaves two questions: which name is the company, and where Tickets goes. */
async function unsure(page: Page) {
  await page.setContent(`<h1>Maya Fernandes</h1><p>maya@example.com</p><h2>Experience</h2>
    <p>Lumen</p><p>Vega</p><p>2021 – 2023</p>
    <h2>Skills</h2><p>Go, SQL</p><h2>Tickets</h2><p>Forklift licence</p>`);
  return { name: "cv.pdf", mimeType: "application/pdf", buffer: await page.pdf() };
}

test("a first import that can't place everything asks before it goes in", async ({ page }) => {
  const file = await unsure(page);
  const profile = async () =>
    ((await claude.call("profile get")) as { profile: { work?: object[] } }).profile;
  await page.goto("/");
  await page.locator('input[type="file"]').setInputFiles(file);

  const dialog = page.getByRole("dialog", { name: "Import a resume" });
  await expect(dialog).toContainText("Added to your summary, as no section fits: Tickets.");
  await expect(dialog.getByRole("row")).toHaveText(["RoleCompany", "VegaLumen"]);
  const confirm = dialog.getByRole("button", { name: "Import", exact: true });
  await expect(confirm).toBeFocused();
  expect((await profile()).work).toBeUndefined();

  await dialog.getByRole("button", { name: "Swap roles and companies" }).click();
  await confirm.click();
  await expect(dialog).toBeHidden();
  await expect(toast(page)).toContainText("Imported cv.pdf");
  expect((await profile()).work).toMatchObject([{ position: "Lumen", name: "Vega" }]);
});

test("Undo for a removed entry and for an import stays until it is used", async ({ page }) => {
  await ensureProfile(claude);
  await page.clock.install();
  await page.goto("/profile?sec=work");
  const sections = page.getByRole("navigation", { name: "Profile sections" });
  const rows = page.locator(".entry-row__title");
  await expect(rows).toHaveCount(4);

  await page.locator(".entry-row__button", { hasText: "Web developer" }).click();
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(rows).toHaveCount(3);
  await page.clock.fastForward("01:00");
  await expect(toast(page)).toContainText("Removed Web developer");
  // From another section, too.
  await sections.getByRole("link", { name: /^Skills/ }).click();
  await toast(page).getByRole("button", { name: "Undo" }).click();
  await sections.getByRole("link", { name: /^Experience/ }).click();
  await expect(rows).toHaveCount(4);

  await page.getByRole("button", { name: "Import a resume" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Import a resume" });
  await dialog
    .locator('input[type="file"]')
    .setInputFiles(join(import.meta.dirname, "fixtures/short.json"));
  await dialog.getByRole("button", { name: "Replace my profile" }).click();
  await expect(rows).toHaveCount(1);
  await page.clock.fastForward("01:00");
  await toast(page).getByRole("button", { name: "Undo" }).click();
  await expect(rows).toHaveCount(4);
});

test("a card held over its own column shows that nothing will change", async ({ page }) => {
  test.skip(isPhone(page), "A mouse drags on wide screens");
  await ensureProfile(claude);
  await create("Older");
  await create("Newer");
  await page.goto("/");
  const companies = column(page, "drafting").locator(".board-card__company");
  await expect(companies).toHaveText(["Newer", "Older"]);

  const box = await card(page, "Older").boundingBox();
  if (!box) throw new Error("No card to drag");
  await page.mouse.move(box.x + 30, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(box.x + 50, box.y + 30, { steps: 4 });
  await expect(page.locator(".board-card--ghost")).toBeVisible();
  await expect(companies).toHaveText(["Newer", "Older"]);
  await expect(page.locator(".board-column--target")).toHaveCount(0);

  // Over another column it moves there; back home, it is where it was.
  const applied = await column(page, "applied").boundingBox();
  if (!applied) throw new Error("No column to drag to");
  await page.mouse.move(applied.x + 40, applied.y + 60, { steps: 4 });
  await expect(column(page, "applied")).toHaveClass(/board-column--target/);
  await page.mouse.move(box.x + 30, box.y + 20, { steps: 4 });
  await expect(companies).toHaveText(["Newer", "Older"]);
  await page.mouse.up();
  await expect(companies).toHaveText(["Newer", "Older"]);
});

test("returning to the board shows the pages at once", async ({ page }) => {
  await ensureProfile(claude);
  await create("Lumen");
  await page.goto("/");
  const picture = card(page, "Lumen").locator(".board-thumb img");
  await expect(picture).toHaveCount(1);
  await card(page, "Lumen").getByRole("link", { name: "Lumen" }).click();
  await expect(page.locator(".sheet canvas").first()).toBeVisible();

  // Watch for a card that shows without its picture, however briefly.
  await page.evaluate(() => {
    new MutationObserver(() => {
      for (const shown of document.querySelectorAll(".board-card")) {
        if (!shown.querySelector(".board-thumb img")) document.body.dataset.blank = "";
      }
    }).observe(document.body, { childList: true, subtree: true });
  });
  await page.locator(".back-link").click();
  await expect(picture).toHaveCount(1);
  await expect(page.locator("body")).not.toHaveAttribute("data-blank");
});

test("an almost empty board doesn't scroll", async ({ page }) => {
  await ensureProfile(claude);
  await create("Lumen");
  await page.goto("/");
  await expect(page.locator(".board-thumb img")).toHaveCount(1);
  const past = () =>
    page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
  const sizes = isPhone(page)
    ? [page.viewportSize() as { width: number; height: number }]
    : [
        { width: 1440, height: 900 },
        { width: 1280, height: 720 },
        { width: 800, height: 900 },
      ];
  for (const size of sizes) {
    await page.setViewportSize(size);
    await expect.poll(past, `at ${size.width}`).toBe(0);
  }
});

test("Offer can be set and cleared from the card's menu", async ({ page }) => {
  await ensureProfile(claude);
  await create("Drafted");
  await claude.call("application update", { id: await create("Lumen"), status: "interviewing" });
  await page.goto("/");
  const offer = page.getByRole("menuitemcheckbox", { name: "Offer" });
  const menu = (company: string) => page.getByRole("button", { name: `Actions for ${company}` });

  // Only an interview can bring an offer.
  await menu("Drafted").click();
  await expect(page.getByRole("menuitem", { name: "Archive" })).toBeVisible();
  await expect(offer).toHaveCount(0);
  await page.keyboard.press("Escape");

  const tag = card(page, "Lumen").locator(".board-card__tags").getByText("Offer");
  await menu("Lumen").click();
  await offer.click();
  await expect(tag).toBeVisible();
  await expect(toast(page)).toContainText("Marked an offer from Lumen");
  await toast(page).getByRole("button", { name: "Undo" }).click();
  await expect(tag).toHaveCount(0);

  await menu("Lumen").click();
  await offer.click();
  await expect(toast(page)).toContainText("Marked an offer from Lumen");
  await page.reload();
  await expect(tag).toBeVisible();
  await menu("Lumen").click();
  await expect(offer).toBeChecked();
  await offer.click();
  await expect(tag).toHaveCount(0);
  await expect(toast(page)).toContainText("Cleared the offer from Lumen");
  await page.reload();
  await expect(card(page, "Lumen")).toBeVisible();
  await expect(tag).toHaveCount(0);
});
