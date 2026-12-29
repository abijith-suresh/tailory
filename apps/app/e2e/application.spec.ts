import {
  type Agent,
  connectAgent,
  firstPass,
  NORTHWIND,
  profileIds,
  REWORDS,
  secondPass,
  setProfile,
} from "./agent";
import { bar, popover } from "./review";
import { expect, type Page, test } from "./test";

/**
 * The Application page with an agent's changes on it: Claude tailors a resume through the command
 * line, and the page marks what it reworded and left out on the printed lines, for the user to
 * keep or undo.
 */

let agent: Agent;

test.beforeAll(async ({ baseURL }) => {
  agent = await connectAgent(baseURL as string);
  await setProfile(agent);
});

test.afterAll(async () => {
  await agent?.close();
});

const toast = (page: Page) => page.locator(".toast:not([data-leaving])");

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
  await expect(bar(page)).toContainText("Claude reworded 3 bullets and left out 2");
  return id;
}

/** Answers what waits. Until then the bar is about the changes, and the page fit says it runs over. */
async function keepAll(page: Page) {
  await expect(page.locator(".stage-bar")).toHaveCount(1);
  await expect(page.locator(".job__fit-result")).toHaveText(/lines? over 1 page$/);
  await expect(bar(page)).not.toContainText("over 1 page");
  await expect(page.locator(".stage .button--primary")).toHaveText("Review");
  await bar(page).getByRole("button", { name: "Keep all" }).click();
  await expect(bar(page)).toHaveCount(0);
  await expect(page.locator(".stage-bar .button--primary")).toHaveCount(1);
}

const mark = (page: Page, text: string) =>
  page.locator(`button[data-mark][aria-label*="${text.slice(0, 40)}"]`);

test("marks the agent's changes on the printed lines and reviews them one by one", async ({
  page,
}) => {
  await seed(page);
  await expect(page.locator("button.mark-line[data-mark]")).toHaveCount(3);
  await expect(page.locator("button.mark-cut")).toHaveCount(2);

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
  await expect(toast(page)).toContainText("Undone");
  await expect(bar(page)).toContainText("reworded 2 bullets and left out 2");
  await toast(page).getByRole("button", { name: "Redo" }).click();
  await expect(bar(page)).toContainText("reworded 3 bullets and left out 2");

  // Undo one left-out line.
  await mark(page, "Built an interactive route map").click();
  await expect(popover(page)).toContainText("Claude left this out");
  await popover(page).getByRole("button", { name: "Undo" }).click();
  await expect(bar(page)).toContainText("reworded 3 bullets and left out 1");

  // Keep one reworded line, and take that back.
  await mark(page, REWORDS.booking).click();
  await popover(page).getByRole("button", { name: "Keep" }).click();
  await expect(toast(page)).toContainText("Kept");
  await expect(bar(page)).toContainText("reworded 2 bullets and left out 1");
  await toast(page).getByRole("button", { name: "Undo" }).click();
  await expect(bar(page)).toContainText("reworded 3 bullets and left out 1");

  // Undo all, then redo.
  await page.getByRole("button", { name: "Undo all" }).click();
  await expect(toast(page)).toContainText("Undid Claude’s changes");
  await expect(bar(page)).toHaveCount(0);
  await toast(page).getByRole("button", { name: "Redo" }).click();
  await expect(bar(page)).toContainText("reworded 3 bullets and left out 1");

  // Keep all, and take it back.
  await page.getByRole("button", { name: "Keep all" }).click();
  await expect(toast(page)).toContainText("Kept Claude’s changes");
  await expect(bar(page)).toHaveCount(0);
  await toast(page).getByRole("button", { name: "Undo" }).click();
  await expect(bar(page)).toContainText("reworded 3 bullets and left out 1");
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
  await expect(popover(page)).toBeFocused();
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

  // Undo takes the mark away and goes on: closed there, focus is on that one's mark.
  await mark(page, "Built an interactive route map").focus();
  await page.keyboard.press("Enter");
  await popover(page).getByRole("button", { name: "Undo" }).press("Enter");
  await expect(toast(page)).toContainText("Undone");
  await expect(mark(page, "Built an interactive route map")).toHaveCount(0);
  await expect(popover(page)).toBeFocused();
  await expect(popover(page)).toContainText("contrast-cli");
  await page.keyboard.press("Escape");
  await expect.poll(focusedMark).not.toBeNull();
  await expect(mark(page, "contrast-cli")).toBeFocused();
});

test("leaves a line alone when it changed again since, and says so", async ({ page }) => {
  const id = await seed(page);
  await mark(page, REWORDS.lead).click();
  await expect(popover(page)).toBeVisible();

  const { work, bullet } = await profileIds(agent);
  await agent.call("application tailor", {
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
  await expect(toast(page)).toHaveText(/^It changed again since you opened this page/);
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
  // Editing the line counts as reviewing it, and goes on to the next.
  await expect(bar(page)).toContainText("reworded 2 bullets and left out 2");
  await expect(popover(page)).toContainText("Rebuilt the booking flow");
});

test("downloading doesn't keep the changes, or ask about a resume that runs over", async ({
  page,
}) => {
  const id = await seed(page);
  await agent.call("application tailor", { id, autoFit: false });
  await expect(page.locator(".job__fit-result")).toHaveText(/lines? over 1 page$/);
  // One bar and one main button, whatever there is to say.
  await expect(page.locator(".stage-bar")).toHaveCount(1);
  await expect(page.locator(".button--primary:visible")).toHaveText(["Review"]);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download PDF" }).click();
  expect((await download).suggestedFilename()).toMatch(/\.pdf$/);
  await page.reload();
  await drawn(page);
  await expect(bar(page)).toContainText("reworded 3 bullets and left out 2");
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
  await keepAll(page);
  // One Tighten button, in the bar; the cut line is only a label.
  await expect(page.getByRole("button", { name: "Tighten to fit" })).toHaveCount(1);
  await expect(page.locator(".cut-line button")).toHaveCount(0);
  await expect(page.locator(".sheet__hatch")).toHaveCount(1);
  await expect(page.locator(".stage-bar--over")).toContainText("over 1 page");
  // Said once: the bar, not the header or the sidebar too.
  await expect(page.locator(".job__fit-result")).toHaveText("");

  await page.locator(".stage-bar--over").getByRole("button", { name: "Tighten to fit" }).click();
  await expect(toast(page)).toContainText("Fits on 1 page");
  await expect(page.locator(".cut-line")).toHaveCount(0);
  await expect(page.locator(".seam")).toBeVisible();
  await expect(page.locator(".stage-bar--over")).toHaveCount(0);
  await expect(page.locator(".job__fit-result")).toHaveText("Fits on 1 page");
});

test("leaves nothing behind when you go away and come back", async ({ page }) => {
  const id = await seed(page);
  await mark(page, REWORDS.lead).click();
  await expect(popover(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await mark(page, "Built an interactive route map").click();
  await popover(page).getByRole("button", { name: "Undo" }).click();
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
    marks: document.querySelectorAll(".marks").length,
  }));
  expect(left).toEqual({ popovers: 0, toasts: 0, marks: 0 });

  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`/applications/${id}$`));
  await drawn(page);
  await expect(bar(page)).toContainText("reworded 3 bullets and left out 1");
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
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Application not found");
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
  await keepAll(page);
  const over = page.locator(".stage-bar--over");
  await expect(over).toContainText("Tightening won’t fit it.");
  await expect(page.getByRole("button", { name: "Tighten to fit" })).toHaveCount(0);
  const leaveOut = over.getByRole("link", { name: "Choose what to leave out" });
  await expect(leaveOut).toHaveClass(/button--primary/);
  await expect(leaveOut).toHaveAttribute("href", `/applications/${id}/tailor`);
});

test("the review bars stay in view over the resume, under the page's bar without a gap", async ({
  page,
}) => {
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
  const header = await page.locator(".pane--desk > .bar").boundingBox();
  // Right under the bar, with no gap for the page to show through. A phone's bar scrolls away.
  const top = await page.getByRole("banner").boundingBox();
  const under = Math.max(...[top, header].map((box) => (box?.y ?? 0) + (box?.height ?? 0)));
  expect(Math.abs((stack?.y ?? 0) - under)).toBeLessThan(2);
  const backing = await page
    .locator(".stage__bars")
    .evaluate((element) => getComputedStyle(element).backgroundColor);
  expect(backing).not.toMatch(/rgba\(.*, 0\)|transparent/);
});
