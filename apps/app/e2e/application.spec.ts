import { expect, type Page, test } from "@playwright/test";

import {
  type Agent,
  connectAgent,
  ensureProfile,
  firstPass,
  NORTHWIND,
  profileIds,
  REWORDS,
  secondPass,
} from "./agent";

/**
 * The Application page with an agent's changes on it: Claude tailors a resume through the command
 * line, and the page marks what it reworded and left out on the printed lines, for the user to
 * keep or undo.
 */

let agent: Agent;

test.beforeAll(async ({ baseURL }) => {
  agent = await connectAgent(baseURL as string);
  await ensureProfile(agent);
});

test.afterAll(async () => {
  await agent?.close();
});

const bar = (page: Page) => page.locator(".stage-bar").filter({ hasText: "Claude" });
const toast = (page: Page) => page.locator(".toast:not([data-leaving])");
const popover = (page: Page) => page.locator(".change-pop:popover-open");

/** Waits for the pages to be drawn. */
async function drawn(page: Page) {
  await expect(page.locator(".sheet canvas").first()).toBeVisible();
}

/**
 * Claude's first pass, kept in the browser, then its second: three lines reworded in one change
 * and two things left out in another.
 */
async function seed(page: Page, company = NORTHWIND.company) {
  const id = await firstPass(agent, { ...NORTHWIND, company }, { autoFit: true, extraCuts: true });
  await page.goto(`/applications/${id}`);
  await drawn(page);
  await page.getByRole("button", { name: "Keep all" }).click();
  await expect(bar(page)).toHaveCount(0);
  await secondPass(agent, id);
  await page.reload();
  await drawn(page);
  await expect(bar(page)).toContainText("Claude reworded 3 lines and left out 2");
  return id;
}

const mark = (page: Page, text: string) =>
  page.locator(`button[data-mark][aria-label*="${text.slice(0, 40)}"]`);

test("marks the agent's changes on the printed lines and reviews them one by one", async ({
  page,
}) => {
  await seed(page);
  await expect(page.locator("button.mark-line[data-mark]")).toHaveCount(3);
  await expect(page.locator("button.mark-cut")).toHaveCount(2);
  await expect(page.locator(".stage-missing")).toHaveCount(0);

  // Each highlight sits inside a page.
  const sheet = await page.locator(".sheet").first().boundingBox();
  const lead = await mark(page, REWORDS.lead).boundingBox();
  expect(lead && sheet && lead.x > sheet.x && lead.x + lead.width <= sheet.x + sheet.width).toBe(
    true
  );

  // Undo one reworded line, then redo it.
  await mark(page, REWORDS.lead).click();
  await expect(popover(page)).toContainText("Claude reworded this");
  await expect(popover(page)).toContainText("Lead the web platform team of six");
  await popover(page).getByRole("button", { name: "Undo" }).click();
  await expect(toast(page)).toContainText("Back to the earlier wording");
  await expect(bar(page)).toContainText("reworded 2 lines and left out 2");
  await toast(page).getByRole("button", { name: "Redo" }).click();
  await expect(bar(page)).toContainText("reworded 3 lines and left out 2");

  // Put one left-out line back.
  await mark(page, "Built an interactive route map").click();
  await expect(popover(page)).toContainText("Claude left this out");
  await popover(page).getByRole("button", { name: "Put it back" }).click();
  await expect(toast(page)).toContainText("Put back");
  await expect(bar(page)).toContainText("reworded 3 lines and left out 1");

  // Keep keeps the whole change: all three reworded lines.
  await mark(page, REWORDS.booking).click();
  await popover(page).getByRole("button", { name: "Keep all 3" }).click();
  await expect(bar(page)).toContainText("Claude left out 1");
  await expect(page.locator("button.mark-line[data-mark]")).toHaveCount(0);

  // Undo all, then redo.
  await page.getByRole("button", { name: "Undo all" }).click();
  await expect(toast(page)).toContainText("Undid 1 change by Claude");
  await expect(bar(page)).toHaveCount(0);
  await toast(page).getByRole("button", { name: "Redo" }).click();
  await expect(bar(page)).toContainText("Claude left out 1");

  // Keep all, and take it back.
  await page.getByRole("button", { name: "Keep all" }).click();
  await expect(toast(page)).toContainText("Kept 1 change");
  await expect(bar(page)).toHaveCount(0);
  await toast(page).getByRole("button", { name: "Undo" }).click();
  await expect(bar(page)).toContainText("Claude left out 1");
});

test("the popover gives focus back to its mark, or the next one once it's gone", async ({
  page,
}) => {
  await seed(page);
  const focusedMark = () =>
    page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.mark ?? null);

  // Escape: back on the mark it opened from.
  await mark(page, REWORDS.lead).focus();
  await page.keyboard.press("Enter");
  await expect(popover(page).getByRole("button", { name: /^Keep/ })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(popover(page)).toHaveCount(0);
  await expect(mark(page, REWORDS.lead)).toBeFocused();

  // Cancelling an edit goes back to Edit.
  await page.keyboard.press("Enter");
  await popover(page).getByRole("button", { name: "Edit" }).click();
  await expect(popover(page).getByRole("textbox")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(popover(page).getByRole("button", { name: "Edit" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(mark(page, REWORDS.lead)).toBeFocused();

  // Put it back takes the mark away: focus lands on another mark, and stays once it reloads.
  await mark(page, "Built an interactive route map").focus();
  await page.keyboard.press("Enter");
  await popover(page).getByRole("button", { name: "Put it back" }).press("Enter");
  await expect(toast(page)).toContainText("Put back");
  await expect(mark(page, "Built an interactive route map")).toHaveCount(0);
  await expect.poll(focusedMark).not.toBeNull();
});

test("explains why an undo can't happen when the line changed again", async ({ page }) => {
  const id = await seed(page);
  await mark(page, REWORDS.lead).click();
  await expect(popover(page)).toBeVisible();

  const { work, bullet } = await profileIds(agent);
  await agent.call("tailor_application", {
    id,
    reword: [
      {
        itemId: bullet(work("Cartwheel"), "Lead the web platform"),
        field: "text",
        text: "Lead checkout's web platform team of six.",
      },
    ],
  });
  await popover(page).getByRole("button", { name: "Undo" }).click();
  await expect(page.locator(".toast--error")).toContainText(
    "This line was changed again since. It now reads “Lead checkout's web platform team of six.”"
  );
  // The page now shows the newer change.
  await expect(mark(page, "Lead checkout's web platform")).toHaveCount(1);
});

test("edits a reworded line for this application", async ({ page }) => {
  await seed(page);
  await mark(page, REWORDS.bundle).click();
  await popover(page).getByRole("button", { name: "Edit" }).click();
  const box = popover(page).getByRole("textbox", { name: "Wording for this application" });
  await box.fill("Cut the checkout bundle by 38%, lifting completed checkouts by 6%.");
  await box.press("Enter");
  await expect(popover(page)).toHaveCount(0);
  // Editing the line counts as reviewing it.
  await expect(bar(page)).toContainText("reworded 2 lines and left out 2");
});

test("downloading the PDF doesn't keep the changes", async ({ page }) => {
  await seed(page);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download PDF" }).click();
  expect((await download).suggestedFilename()).toMatch(/\.pdf$/);
  await page.reload();
  await drawn(page);
  await expect(bar(page)).toContainText("Claude reworded 3 lines and left out 2");
});

test("closes with an outcome, flags an offer, and saves notes silently", async ({ page }) => {
  const id = await firstPass(agent, { company: "Brightline", role: "Lead frontend engineer" });
  await page.goto(`/applications/${id}`);
  await drawn(page);

  // Status changes in one place: the menu in the header.
  const choose = async (label: string) => {
    await page.locator(".status-pill").click();
    await page.getByRole("menuitemcheckbox", { name: label, exact: true }).click();
  };
  await choose("Interviewing");
  await expect(toast(page)).toContainText("Moved to Interviewing");
  await choose("Offer");
  await expect(page.locator(".status-pill")).toContainText("Offer");

  await choose("Declined");
  await expect(toast(page)).toContainText("Moved to Closed, declined");
  await expect(page.locator(".status-pill")).toContainText("Declined");
  await expect(page.locator(".status-pill")).not.toContainText("Offer");

  const notes = page.getByRole("textbox", { name: "Notes" });
  await notes.fill("Declined: the role moved to Berlin.");
  await page.waitForTimeout(1500);
  await expect(page.locator(".toast--error")).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("textbox", { name: "Notes" })).toHaveValue(
    "Declined: the role moved to Berlin."
  );
});

test("draws the cut line past the page target, and tightens to fit", async ({ page }) => {
  const id = await firstPass(
    agent,
    { company: "Lumen Health", role: "Senior frontend engineer, patient app" },
    { autoFit: false, extraCuts: true }
  );
  await page.goto(`/applications/${id}`);
  await drawn(page);
  await expect(page.locator(".cut-line")).toContainText("Page 1 ends here");
  // One Tighten button, in the bar; the cut line is only a label.
  await expect(page.getByRole("button", { name: "Tighten to fit" })).toHaveCount(1);
  await expect(page.locator(".cut-line button")).toHaveCount(0);
  await expect(page.locator(".sheet--over .sheet__hatch")).toHaveCount(1);
  await expect(page.locator(".stage-bar--over")).toContainText("over 1 page");
  // Said once: the bar, not the header or the sidebar too.
  await expect(page.locator(".job__fit-result")).toHaveCount(0);

  await page.locator(".stage-bar--over").getByRole("button", { name: "Tighten to fit" }).click();
  await expect(toast(page)).toContainText("Fits on 1 page");
  await expect(page.locator(".cut-line")).toHaveCount(0);
  await expect(page.locator(".seam")).toContainText("Fits on 1 page");
  await expect(page.locator(".stage-bar--over")).toHaveCount(0);
  await expect(page.locator(".job__fit-result")).toContainText("1 page");
});

test("leaves nothing behind when you go away and come back", async ({ page }) => {
  const id = await seed(page);
  await mark(page, REWORDS.lead).click();
  await expect(popover(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await mark(page, "Built an interactive route map").click();
  await popover(page).getByRole("button", { name: "Put it back" }).click();
  await expect(toast(page)).toBeVisible();
  await mark(page, REWORDS.bundle).click();
  await expect(popover(page)).toBeVisible();

  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Profile" })
    .click();
  await expect(page.locator("main h1")).toHaveText("Profile");
  const left = await page.evaluate(() => ({
    popovers: document.querySelectorAll(":popover-open").length,
    toasts: document.querySelectorAll(".toast").length,
    marks: document.querySelectorAll(".marks, .stage-bar").length,
  }));
  expect(left).toEqual({ popovers: 0, toasts: 0, marks: 0 });

  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`/applications/${id}$`));
  await drawn(page);
  await expect(bar(page)).toContainText("reworded 3 lines and left out 1");
  await expect(popover(page)).toHaveCount(0);
  await page.waitForTimeout(1000);
  const running = await page.evaluate(
    () =>
      document
        .getAnimations()
        .filter(
          (animation) =>
            animation.playState === "running" &&
            animation.effect?.getComputedTiming().iterations !== Number.POSITIVE_INFINITY
        ).length
  );
  expect(running).toBe(0);
});

test("archives from the menu and deletes after asking", async ({ page }) => {
  const id = await firstPass(agent, { company: "Initech", role: "Frontend engineer" });
  await page.goto(`/applications/${id}`);
  await drawn(page);
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Archive" }).click();
  await expect(toast(page)).toContainText("Archived");

  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Delete application" }).click();
  const dialog = page.getByRole("dialog", { name: "Delete Initech?" });
  await dialog.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page).toHaveURL(/\/$/);
  await page.goto(`/applications/${id}`);
  await expect(page.locator("main h1")).toHaveText("Application not found");
});

test("offers only leaving things out when even the tightest spacing won't fit", async ({
  page,
}) => {
  const id = await firstPass(
    agent,
    { company: "Orbital Maps", role: "Senior frontend engineer, map platform" },
    { autoFit: false }
  );
  await page.goto(`/applications/${id}`);
  await drawn(page);
  const over = page.locator(".stage-bar--over");
  await expect(over).toContainText("Even the tightest spacing won’t fit it.");
  await expect(page.getByRole("button", { name: "Tighten to fit" })).toHaveCount(0);
  const leaveOut = over.getByRole("link", { name: "Choose what to leave out" });
  await expect(leaveOut).toHaveClass(/button--primary/);
  await expect(leaveOut).toHaveAttribute("href", `/applications/${id}/tailor`);
});

test("keeps the page from showing through the bars as it scrolls", async ({ page }) => {
  const id = await firstPass(
    agent,
    { company: "Halcyon", role: "Frontend engineer" },
    { autoFit: false, extraCuts: true }
  );
  await secondPass(agent, id);
  await page.goto(`/applications/${id}`);
  await drawn(page);
  await page.locator(".cut-line").scrollIntoViewIfNeeded();
  const stack = await page.locator(".stage__bars").boundingBox();
  const header = await page.locator(".app-header").boundingBox();
  // Stuck right under the header, with no gap for the page to show through.
  expect(Math.abs((stack?.y ?? 0) - ((header?.y ?? 0) + (header?.height ?? 0)))).toBeLessThan(2);
  const backing = await page
    .locator(".stage__bars")
    .evaluate((element) => getComputedStyle(element).backgroundColor);
  expect(backing).not.toMatch(/rgba\(.*, 0\)|transparent/);
});
