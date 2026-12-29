import { PROFILE } from "./agent";
import { bar, keepAll, undoAll } from "./review";
import { claude, expect, type Page, test } from "./tailory";

/**
 * The next step of an application: set, changed and cleared on its page and from its card, the
 * order it gives the board, an agent's to keep or undo, and the person's own day.
 */

const LONG =
  "Send the take-home task and the references to Alexandra-Konstantina Papadimitriou-Weissenberger before noon";

test.beforeEach(() => claude.call("profile update", { replace: PROFILE }));

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 720;
const get = (id: string) => claude.call("application get", { id });
const update = (id: string, input: Record<string, unknown>) =>
  claude.call("application update", { id, ...input });
/** A company of the test's own, as the runs share one board. */
let made = 0;
const named = (name: string) => `${name} ${Date.now().toString(36)}${made++}`;
const create = async (company: string, fields?: Record<string, unknown>) => {
  const job = { company, role: "Engineer" };
  const { id } = (await claude.call("application create", job)) as { id: string };
  if (fields) await update(id, fields);
  return id;
};
const stepOf = async (id: string) => {
  const { nextStep = null, nextStepAt = null } = await get(id);
  return [nextStep, nextStepAt && String(nextStepAt).slice(0, 10)];
};

const open = async (page: Page, id: string) => {
  await page.goto(`/applications/${id}`);
  await expect(page.locator(".sheet canvas").first()).toBeVisible();
};
const toast = (page: Page) => page.locator(".toast:not([data-leaving])").last();
const undo = (page: Page) => toast(page).getByRole("button", { name: "Undo" }).click();
const dialog = (page: Page) => page.getByRole("dialog", { name: "Next step", exact: true });
const what = (page: Page) => dialog(page).getByLabel("What");
const day = (page: Page) => dialog(page).getByLabel("Day");
const save = (page: Page) => dialog(page).getByRole("button", { name: "Save" }).click();
const pane = (page: Page) => page.getByRole("region", { name: "Next step" });
const inPane = (page: Page, name: string) => pane(page).getByRole("button", { name });
const card = (page: Page, id: string) => page.locator(`[data-flip-key="${id}"]`);
const step = (page: Page, id: string) => card(page, id).locator(".board-card__step");
const choose = async (page: Page, id: string, label: string) => {
  const more = card(page, id).getByRole("button", { name: /^Actions for/ });
  await more.scrollIntoViewIfNeeded();
  await more.click();
  await page.getByRole("menuitem", { name: label, exact: true }).click();
};

test("is set, changed and cleared at the top of the job pane, with Undo", async ({ page }) => {
  const id = await create(named("Lumen"), { status: "interviewing" });
  await open(page, id);
  await expect(page.locator(".job__title").first()).toHaveText("Next step");
  await inPane(page, "Set next step").click();
  await expect(what(page)).toBeFocused();

  // A day alone is refused by the text, which is what is missing.
  await day(page).fill("2199-01-08");
  await save(page);
  await expect(what(page)).toBeFocused();
  await expect(what(page)).toHaveAttribute("aria-invalid", "true");
  await expect(what(page)).toHaveAccessibleDescription(
    "Say what the next step on 8 Jan 2199 is. A day needs a text."
  );
  await what(page).fill("Interview");
  await expect(what(page)).not.toHaveAttribute("aria-invalid", "true");

  // Half typed, the day isn't lost without a word: the browser says so and stays on it.
  await day(page).focus();
  await page.keyboard.press("Backspace");
  await save(page);
  await expect(day(page)).toBeFocused();
  await expect(dialog(page)).toBeVisible();
  expect(await stepOf(id)).toEqual([null, null]);
  await day(page).fill("2199-01-08");
  await save(page);
  await expect(dialog(page)).toBeHidden();
  await expect(pane(page)).toContainText("Interview, Tue 8 Jan 2199");
  await expect(toast(page)).toContainText("Next step set");
  await expect(inPane(page, "Change next step")).toBeFocused();
  expect(await stepOf(id)).toEqual(["Interview", "2199-01-08"]);

  // A text is enough, and a day that has passed says so.
  await inPane(page, "Change next step").click();
  await expect(what(page)).toHaveValue("Interview");
  await expect(day(page)).toHaveValue("2199-01-08");
  await day(page).fill("2019-01-08");
  await save(page);
  await expect(pane(page)).toContainText("Interview, Tue 8 Jan 2019 has passed");
  await inPane(page, "Change next step").click();
  await what(page).fill("Wait for an answer");
  await day(page).fill("");
  await save(page);
  await expect(pane(page).locator(".job__step")).toHaveText("Wait for an answer");

  await inPane(page, "Clear next step").click();
  await expect(pane(page).locator(".job__step")).toHaveCount(0);
  await expect(toast(page)).toContainText("Next step cleared");
  await expect(inPane(page, "Set next step")).toBeFocused();
  expect(await stepOf(id)).toEqual([null, null]);
  await undo(page);
  await expect(pane(page).locator(".job__step")).toHaveText("Wait for an answer");

  // Closing takes it away with the move, and Undo brings both back.
  await page.locator(".status-pill").click();
  await page.getByRole("menuitemcheckbox", { name: "Rejected" }).click();
  await expect(toast(page)).toContainText("Moved to Closed");
  await expect(pane(page)).toHaveCount(0);
  await undo(page);
  await expect(pane(page).locator(".job__step")).toHaveText("Wait for an answer");
  expect(await get(id)).toMatchObject({ status: "interviewing", nextStep: "Wait for an answer" });
});

test("from a card's menu it moves the card to its place, and back with Undo", async ({ page }) => {
  await page.addInitScript(() => {
    const slid: string[] = [];
    Object.assign(window, { slid });
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (this: HTMLElement, frames, options) {
      const { translate } = (frames as Keyframe[])[0] ?? {};
      if (this.dataset.flipKey && translate) slid.push(this.dataset.flipKey);
      return animate.call(this, frames, options);
    };
  });
  const names = ["Harbour", "Quarry", "Tide"].map(named);
  const [first, second, third] = [
    await create(names[0] as string, { status: "applied", appliedAt: "2019-03-01" }),
    await create(names[1] as string, { status: "applied", nextStep: "Call" }),
    await create(names[2] as string, {
      status: "applied",
      nextStep: "Interview",
      nextStepAt: "2198-02-01",
    }),
  ] as const;
  const mine = [first, second, third];
  await page.goto("/");
  const order = () =>
    page
      .locator('[data-column="applied"] .board-card')
      .evaluateAll(
        (cards, ids) =>
          cards
            .map((each) => (each as HTMLElement).dataset.flipKey)
            .filter((id) => ids.includes(id as string)),
        mine as (string | undefined)[]
      );
  expect(await order()).toEqual([third, second, first]);
  await expect(card(page, first)).toContainText(/Applied \d+ years ago/);
  await expect(card(page, first).locator(".board-card__foot")).not.toContainText(/moved/i);

  const slid = () => page.evaluate(() => (window as unknown as { slid: string[] }).slid.splice(0));
  await slid();
  await choose(page, first, "Set next step");
  await what(page).fill("Second interview");
  await day(page).fill("2198-01-01");
  await save(page);
  await expect(step(page, first)).toHaveText("Second interview, Mon 1 Jan 2198");
  expect(await order()).toEqual([first, third, second]);
  expect(await slid()).toContain(first);
  await expect(card(page, first)).toBeInViewport();
  await expect(card(page, first).getByRole("button", { name: /^Actions for/ })).toBeFocused();
  await expect(card(page, first).locator(".board-card__foot")).toHaveCount(0);
  await undo(page);
  await expect.poll(order).toEqual([third, second, first]);
  expect(await slid()).toContain(first);
  await expect.poll(() => stepOf(first)).toEqual([null, null]);

  await choose(page, third, "Change next step");
  await expect(what(page)).toHaveValue("Interview");
  await day(page).fill("");
  await save(page);
  await expect(step(page, third)).toHaveText("Interview");
  await choose(page, third, "Clear next step");
  await expect(step(page, third)).toHaveCount(0);
  await expect(card(page, third)).toContainText("Applied today");
  await expect(card(page, third).getByRole("button", { name: /^Actions for/ })).toBeFocused();
  expect(await stepOf(third)).toEqual([null, null]);
});

test("a dragged card lands where its next step puts it", async ({ page }) => {
  test.skip(isPhone(page), "a finger drags the same way, by the same code");
  const [stays, moves] = [
    await create(named("Orbital"), {
      status: "interviewing",
      nextStep: "Interview",
      nextStepAt: "2001-01-01",
    }),
    await create(named("Kelp"), { nextStep: "Call", nextStepAt: "2001-01-02" }),
  ];
  await page.goto("/");
  const from = await card(page, moves).locator(".board-card__role").boundingBox();
  const to = await page.locator('[data-column="interviewing"]').boundingBox();
  if (!from || !to) throw new Error("The board isn't there");
  await page.mouse.move(from.x + 20, from.y + 5);
  await page.mouse.down();
  await page.mouse.move(to.x + 100, to.y + 300, { steps: 12 });
  const column = page.locator('[data-column="interviewing"] .board-card');
  const places = () =>
    column.evaluateAll(
      (cards, ids) =>
        ids.map((id) => cards.findIndex((each) => (each as HTMLElement).dataset.flipKey === id)),
      [stays, moves]
    );
  const [above = -1, held] = await places();
  expect(above).toBeGreaterThanOrEqual(0);
  expect(held).toBe(above + 1);
  await page.mouse.up();
  await expect(toast(page)).toContainText("moved to Interviewing");
  expect(await places()).toEqual([above, held]);
  await expect(step(page, moves)).toContainText("Call");
  await expect.poll(async () => (await get(moves)).status).toBe("interviewing");
});

test("asks which to keep when an agent changed it meanwhile, clearing too", async ({ page }) => {
  const id = await create(named("Lumen"), { status: "interviewing" });
  const asked = page.getByRole("dialog", { name: "Claude Code changed the next step too" });
  const start = async () => {
    await update(id, { nextStep: "Interview", nextStepAt: "2199-01-08" });
    await open(page, id);
  };
  const theirs = () => update(id, { nextStep: "Call Sam", nextStepAt: "2199-01-07" });

  await start();
  await inPane(page, "Change next step").click();
  await theirs();
  await day(page).fill("2199-01-09");
  await save(page);
  await expect(asked).toContainText("Interview, 9 Jan 2199");
  await expect(asked).toContainText("Call Sam, 7 Jan 2199");
  expect(await stepOf(id)).toEqual(["Call Sam", "2199-01-07"]);
  await asked.getByRole("button", { name: "Use theirs" }).click();
  await expect(dialog(page)).toBeHidden();
  await expect(pane(page)).toContainText("Call Sam");

  await start();
  await inPane(page, "Change next step").click();
  await theirs();
  await day(page).fill("2199-01-09");
  await save(page);
  await asked.getByRole("button", { name: "Use yours" }).click();
  await expect(pane(page)).toContainText("Interview, Wed 9 Jan 2199");
  expect(await stepOf(id)).toEqual(["Interview", "2199-01-09"]);

  // Clearing what the page showed isn't clearing what is there. Escape leaves it.
  await start();
  await page.route("**/presence", (route) => route.abort());
  await theirs();
  await inPane(page, "Clear next step").click();
  await expect(asked).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(asked).toBeHidden();
  expect(await stepOf(id)).toEqual(["Call Sam", "2199-01-07"]);
});

test("an agent's waits as one change, to keep or undo", async ({ page }) => {
  const id = await create(named("Lumen"), { status: "interviewing" });
  await open(page, id);
  await keepAll(page);
  await update(id, { nextStep: "Interview", nextStepAt: "2199-01-08" });
  await expect(pane(page)).toContainText("Interview, Tue 8 Jan 2199");
  await expect(bar(page)).toContainText("Claude Code changed the next step");
  await undoAll(page);
  await expect(bar(page)).toHaveCount(0);
  await expect(pane(page).locator(".job__step")).toHaveCount(0);
  expect(await stepOf(id)).toEqual([null, null]);

  await update(id, { nextStep: "Interview" });
  await expect(pane(page)).toContainText("Interview");
  await keepAll(page);
  await update(id, { nextStep: "Call Sam", nextStepAt: "2199-01-08" });
  await bar(page).getByRole("button", { name: "Review", exact: true }).click();
  const change = page.locator(".change-pop:popover-open");
  await expect(change).toContainText("Interview");
  await expect(change).toContainText("Call Sam, 8 Jan 2199");
  await change.getByRole("button", { name: "Undo" }).click();
  await expect(pane(page).locator(".job__step")).toHaveText("Interview");

  // Closing has the step in it.
  await update(id, { status: "closed", outcome: "rejected" });
  await expect(pane(page)).toHaveCount(0);
  await expect(bar(page)).toContainText("moved it to Closed, rejected");
  await undoAll(page);
  await expect(pane(page).locator(".job__step")).toHaveText("Interview");
});

for (const timezoneId of ["Pacific/Kiritimati", "Pacific/Midway"]) {
  test.describe(`in ${timezoneId}`, () => {
    test.use({ timezoneId });

    test("the day is the person's own, before and after midnight", async ({ page }) => {
      const id = await create(named("Lumen"), { status: "applied", appliedAt: null });
      const sent = await create(named("Tide"), { status: "applied", appliedAt: "2026-11-01" });
      // Half a minute to midnight, on the browser's calendar.
      const at = (time: string) => {
        const zone = timezoneId.endsWith("Midway") ? "-11:00" : "+14:00";
        return new Date(`${time}${zone}`);
      };
      const now = async (time: string) => {
        await page.clock.setFixedTime(at(time));
        await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
      };
      await page.clock.setFixedTime(at("2026-11-10T23:59:30"));
      await open(page, id);
      await inPane(page, "Set next step").click();
      await what(page).fill("Interview");
      await day(page).fill("2026-11-11");
      await save(page);
      await expect(pane(page)).toContainText("Interview, tomorrow");
      await now("2026-11-11T00:00:10");
      await expect(pane(page)).toContainText("Interview, today");
      await now("2026-11-12T00:00:10");
      await expect(pane(page)).toContainText("Interview, Wed 11 Nov has passed");
      expect(await stepOf(id)).toEqual(["Interview", "2026-11-11"]);

      // Loaded anew, the server's day is another than the browser's.
      await page.clock.setFixedTime(at("2026-11-11T23:59:30"));
      await page.goto("/");
      await expect(step(page, id)).toHaveText("Interview, today");
      await expect(card(page, sent)).toContainText("Applied 10 days ago");
      await now("2026-11-12T00:00:10");
      await expect(step(page, id)).toHaveText("Interview, Wed 11 Nov has passed");
      await expect(card(page, sent)).toContainText("Applied 11 days ago");
    });
  });
}

test("a long step fits its card and the pane, on a small phone and with large text", async ({
  page,
}) => {
  test.skip(!isPhone(page), "there is more room on a wide window");
  const fields = { status: "interviewing", nextStep: LONG, nextStepAt: "2001-01-03" };
  const id = await create(named("Allgemeine"), fields);
  /** What sticks out of `within`, or of the window, sideways. */
  const out = (within: string, parts: string) =>
    page
      .locator(within)
      .first()
      .evaluate((box, selector) => {
        const edge = Math.min(box.getBoundingClientRect().right, innerWidth) + 0.5;
        return [...box.querySelectorAll(selector)]
          .filter((part) => part.getBoundingClientRect().right > edge)
          .map((part) => part.className);
      }, parts);
  const onCard = `[data-flip-key="${id}"]`;
  await page.setViewportSize({ width: 360, height: 844 });
  const session = await page.context().newCDPSession(page);
  for (const standard of [16, 32]) {
    await session.send("Page.setFontSizes", { fontSizes: { standard } });
    await page.goto("/");
    await step(page, id).scrollIntoViewIfNeeded();
    await expect(step(page, id)).toContainText("Wed 3 Jan 2001 has passed");
    expect(
      await out(onCard, ".board-card__body, .board-card__body > *, .board-card__step *")
    ).toEqual([]);
    await open(page, id);
    await expect(pane(page)).toContainText(LONG);
    expect(await out("[aria-labelledby='job-step']", "*:not(.visually-hidden)")).toEqual([]);
    // Each has 44 px to press, and none lies over the other.
    const targets = await pane(page)
      .getByRole("button")
      .evaluateAll((all) =>
        all.map((button) => {
          const { left, right, top, bottom } = button.getBoundingClientRect();
          const grown = getComputedStyle(button, "::before");
          return {
            left: left + Number.parseFloat(grown.left),
            right: right - Number.parseFloat(grown.right),
            height: bottom - top - Number.parseFloat(grown.top) - Number.parseFloat(grown.bottom),
          };
        })
      );
    expect(targets).toHaveLength(2);
    for (const { left, right, height } of targets) {
      expect(height).toBeGreaterThanOrEqual(44);
      expect(right - left).toBeGreaterThanOrEqual(44);
    }
    expect(targets[1]?.left).toBeGreaterThanOrEqual(targets[0]?.right ?? 0);
  }
});
