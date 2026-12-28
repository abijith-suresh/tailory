import { FIRST_RUN, fillProfile } from "./helpers";
import { expect, test } from "./test";

/**
 * The Applications board: creating an application through the New application dialog works once
 * the four-column board is rendered, including at 390 px on phones where off-screen columns must
 * not widen the document and push the bottom-sheet dialog below the viewport.
 */

test("creates an application from the board through the New application dialog", async ({
  page,
}, info) => {
  await page.goto("/");
  if (await page.getByRole("heading", { name: FIRST_RUN }).isVisible()) {
    await fillProfile(page, "Board Check");
    await page.goto("/");
  }

  // Ensure the four-column board itself is rendered (empty boards show EmptyState instead).
  if ((await page.locator(".board").count()) === 0) {
    await page.getByRole("button", { name: "New application" }).click();
    const seed = page.getByRole("dialog", { name: "New application" });
    await seed.getByLabel("Company").fill("Board Seed");
    await seed.getByLabel("Role").fill("Staff engineer");
    await seed.getByRole("button", { name: "Create application" }).click();
    await page.waitForURL(/\/applications\//);
    await page.goto("/");
  }

  await expect(page.locator(".board")).toBeVisible();
  const layout = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  // Less by the scrollbar's room, which Chromium leaves out of only one of them when it hides it.
  expect(layout.scrollWidth).toBeLessThanOrEqual(layout.clientWidth);

  const company = `Wayfarer ${info.project.name}`;
  await page.getByRole("button", { name: "New application" }).click();
  const dialog = page.getByRole("dialog", { name: "New application" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel("Company")).toBeFocused();
  await dialog.getByLabel("Company").fill(company);
  await dialog.getByLabel("Role").fill("Frontend engineer");
  await dialog.getByRole("button", { name: "Create application" }).click();

  await page.waitForURL(/\/applications\//);
  await expect(page.locator("main h1")).toHaveText(company);
});

test("search and Show archived stay in the address across a reload", async ({ page }) => {
  await page.goto("/");
  if (await page.getByRole("heading", { name: FIRST_RUN }).isVisible()) {
    await fillProfile(page, "Board Check");
    await page.goto("/");
  }
  if ((await page.locator(".board").count()) === 0) {
    await page.getByRole("button", { name: "New application" }).click();
    const seed = page.getByRole("dialog", { name: "New application" });
    await seed.getByLabel("Company").fill("Board Seed");
    await seed.getByLabel("Role").fill("Staff engineer");
    await seed.getByRole("button", { name: "Create application" }).click();
    await page.waitForURL(/\/applications\//);
    await page.goto("/");
  }

  const search = page.getByRole("searchbox", { name: "Search applications" });
  await expect(search).toHaveAttribute("placeholder", "Search…");
  await search.fill("seed");
  await expect(page).toHaveURL(/[?&]q=seed\b/);
  await page.getByRole("button", { name: "View" }).click();
  await page.getByRole("menuitemcheckbox", { name: /Show archived/ }).click();
  await expect(page).toHaveURL(/[?&]archived=1\b/);

  await page.reload();
  await expect(search).toHaveValue("seed");
  await page.getByRole("button", { name: "View" }).click();
  await expect(page.getByRole("menuitemcheckbox", { name: /Show archived/ })).toBeChecked();
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Clear search" }).click();
  await expect(search).toHaveValue("");
  await expect(search).toBeFocused();
  await expect(page).not.toHaveURL(/[?&]q=/);
});
