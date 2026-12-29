import { PROFILE, profileIds, runCommand } from "./agent";
import { bar, marks, popover } from "./review";
import { claude, expect, type Page, test } from "./tailory";

/**
 * A review loses nothing by accident and says what it is about: a second click answers nothing,
 * the bar's sentence is whole at every width, and what waits shows in Tailor too.
 */

test.beforeEach(() => claude.call("profile update", { replace: PROFILE }));

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 720;
const button = (page: Page, name: string) => bar(page).getByRole("button", { name, exact: true });
const pending = async (id: string) =>
  (await claude.call("application get", { id })).pendingChanges as unknown[];

const open = async (page: Page, path: string) => {
  await page.goto(path);
  await expect(page.locator(".sheet canvas").first()).toBeAttached();
};

/**
 * An application one agent started and another tailored to fit a page, in more than fourteen ways,
 * with a new fact in one.
 */
const tailored = async () => {
  const made = await claude.call("application create", {
    company: "Tidewater",
    role: "Map lead",
    jobDescription: "Build maps.",
  });
  const { id } = made as { id: string };
  const { work, bullet, profile } = await profileIds(claude);
  const [cartwheel, fernway, pixelmint] = [
    work("Cartwheel"),
    work("Fernway Travel"),
    work("Pixelmint Studio"),
  ];
  await runCommand("Codex", "application tailor", {
    id,
    pageTarget: 1,
    sectionOrder: ["summary", "skills", "work", "projects", "education"],
    exclude: [
      "contact:phone",
      bullet(cartwheel, "Partnered"),
      bullet(cartwheel, "Built a feature"),
      bullet(fernway, "Ran fort"),
      bullet(fernway, "Worked with"),
      bullet(pixelmint, "Built mark"),
      bullet(pixelmint, "Taught"),
      work("Northbeam Labs").id,
      profile.projects[1]?.id,
      profile.volunteer[0]?.id,
    ],
    reword: [
      { itemId: "basics", field: "summary", text: "Frontend engineer who builds maps." },
      {
        itemId: bullet(cartwheel, "Cut the"),
        field: "text",
        text: "Cut the checkout bundle by 38%, lifting completed checkouts by 6%.",
      },
    ],
  });
  await claude.call("application update", { id, notes: "Ask about the team." });
  return id;
};

test("a double click or double tap on Review opens the first change, and answers nothing", async ({
  page,
}) => {
  const id = await tailored();
  await open(page, `/applications/${id}`);
  const before = await pending(id);
  const answers = async () => [
    await button(page, "Undo all").boundingBox(),
    await button(page, "Keep all").boundingBox(),
  ];
  const places = await answers();
  const box = await button(page, "Review").boundingBox();
  if (!box) throw new Error("There is no Review");
  // Everywhere on the button, as what takes its place has parts.
  for (const part of [0.1, 0.5, 0.9]) {
    const [x, y] = [box.x + box.width * part, box.y + box.height / 2];
    if (isPhone(page)) {
      await page.touchscreen.tap(x, y);
      await page.touchscreen.tap(x, y);
    } else await page.mouse.dblclick(x, y);
    await expect(bar(page).locator(".stage-bar__count")).toHaveText(/^1 of \d+$/);
    await expect(popover(page)).toBeVisible();
    // Undo all and Keep all are where they were.
    expect(await answers()).toEqual(places);
    expect(await pending(id)).toEqual(before);
    await page.reload();
    await expect(button(page, "Review")).toBeVisible();
    await expect(page.locator(".sheet canvas").first()).toBeAttached();
  }
});

/** What there is to read of the bar's sentence, and whether all of it is in the bar and the window. */
const sentence = (page: Page) =>
  bar(page)
    .locator(".stage-bar__text")
    .evaluate((text) => {
      const own = text.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(text);
      const lines = [...range.getClientRects()];
      const { textOverflow, whiteSpace } = getComputedStyle(text);
      const answers = [...(text.parentElement?.querySelectorAll("button") ?? [])];
      return {
        said: text.textContent?.replaceAll(/\s+/g, " "),
        whole:
          lines.length > 0 &&
          own.width > 0 &&
          (whiteSpace !== "nowrap" || textOverflow !== "ellipsis") &&
          lines.every(
            (line) =>
              line.left >= own.left - 1 &&
              line.right <= own.right + 1 &&
              line.bottom <= own.bottom + 1 &&
              line.right <= document.documentElement.clientWidth
          ),
        // It comes before anything to press, and nothing lies over it.
        first: answers.every((answer) => {
          const box = answer.getBoundingClientRect();
          return box.top >= own.bottom - 1 || box.left >= own.right - 1;
        }),
      };
    });

test("the bar's sentence is whole at every width, and with text at twice the size", async ({
  page,
}) => {
  test.skip(isPhone(page), "This sets its own widths");
  const id = await tailored();
  const session = await page.context().newCDPSession(page);
  const said =
    "Claude Code and Codex added this application, changed the notes, the section order, the page target and the summary, reworded 1 bullet and left out 10 · 1 new fact";
  for (const standard of [16, 32]) {
    await session.send("Page.setFontSizes", { fontSizes: { standard } });
    for (const width of [390, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await open(page, `/applications/${id}`);
      const whole = { said, whole: true, first: true };
      expect(await sentence(page), `${width}px, text of ${standard}px`).toEqual(whole);
      await button(page, "Review").click();
      await expect(popover(page)).toBeVisible();
      expect(await sentence(page), `${width}px, reviewing`).toEqual(whole);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
      ).toBeLessThanOrEqual(0);
    }
  }
});

test("a rewording has its new words beside the old where the page is too small to read", async ({
  page,
}) => {
  const id = await tailored();
  await open(page, `/applications/${id}`);
  await page.locator('button[data-mark][aria-label*="Cut the checkout"]').first().click();
  await expect(popover(page).getByText("Cut the checkout bundle by 38% and median")).toBeVisible();
  const now = popover(page).getByText("lifting completed checkouts by 6%");
  if (isPhone(page)) await expect(now).toBeVisible();
  else await expect(now).toBeHidden();
  // All of it is in the card, and the card is clear of the line it is about.
  await expect
    .poll(() =>
      page.evaluate(() => {
        const mark = document.querySelector("button[data-mark][aria-expanded=true]");
        const list = document.querySelector(".change-pop__list");
        const [card, line] = [list?.closest(".change-pop"), mark].map((element) =>
          element?.getBoundingClientRect()
        );
        if (!list || !card || !line) return false;
        const apart = card.top >= line.bottom || card.bottom <= line.top || card.left >= line.right;
        return apart && list.scrollHeight <= list.clientHeight + 1;
      })
    )
    .toBe(true);
});

test("the open change shows where its bullets were left out, and no other does", async ({
  page,
}) => {
  const id = await tailored();
  await open(page, `/applications/${id}`);
  const gap = page.locator(".mark-gap");
  await expect(marks(page).first()).toBeVisible();
  await expect(gap).toHaveCount(0);
  const cut = page.locator(".mark-cut", { hasText: "2" }).first();
  await cut.click();
  await expect(gap).toHaveCount(1);
  // It grows in from the mark, across the lines. Measured at once, as the page can still scroll.
  await expect
    .poll(() =>
      page.evaluate(() => {
        const box = (selector: string) =>
          document.querySelector(selector)?.getBoundingClientRect() ?? new DOMRect();
        const [line, sheet] = [box(".mark-gap"), box(".sheet")];
        const tab = box(".mark-cut[aria-expanded=true]");
        const middle = ({ top, height }: DOMRect) => top + height / 2;
        return line.width > sheet.width * 0.8 && Math.abs(middle(line) - middle(tab)) < 12;
      })
    )
    .toBe(true);
  await page.keyboard.press("Escape");
  await expect(gap).toHaveCount(0);
});

test("Tailor says what waits and where, and Review there opens the first of it", async ({
  page,
}) => {
  const id = await tailored();
  await open(page, `/applications/${id}/tailor`);
  const changed = page
    .getByRole("navigation", { name: "Application sections" })
    .getByRole("link")
    .filter({ has: page.locator(".sidenav__changed") });
  await expect(changed).toHaveText([
    /^Basics/,
    /^Summary/,
    /^Skills/,
    /^Experience/,
    /^Projects/,
    /^Volunteer/,
  ]);
  const waits = page.getByRole("group", { name: "Changes to review" }).filter({ visible: true });
  await expect(waits).toHaveCount(1);
  await expect(waits).toContainText("Claude Code and Codex added this application");
  await waits.getByRole("link", { name: "Review" }).click();
  await expect(page).toHaveURL(new RegExp(`/applications/${id}$`));
  await expect(bar(page).locator(".stage-bar__count")).toHaveText(/^1 of \d+$/);
  await expect(popover(page)).toBeVisible();

  // Once, though: Back and Forward come to the page as it is.
  await page.reload();
  await expect(button(page, "Review")).toBeVisible();
  await expect(popover(page)).toHaveCount(0);
  await button(page, "Keep all").click();
  await expect(bar(page)).toHaveCount(0);
  await open(page, `/applications/${id}/tailor`);
  await expect(waits).toHaveCount(0);
  await expect(changed).toHaveCount(0);
});

test("moving it to Applied shows what it says of the sent resume", async ({ page }) => {
  const id = await tailored();
  await open(page, `/applications/${id}`);
  await button(page, "Keep all").click();
  await expect(bar(page)).toHaveCount(0);
  // It fits, so nothing was over the resume where the words come in.
  await expect(page.locator(".job__fit-result")).toHaveText("Fits on 1 page");
  await page.evaluate(() => window.scrollTo({ top: 36, behavior: "instant" }));
  await page.locator(".status-pill").click();
  await page.getByRole("menuitemcheckbox", { name: "Applied", exact: true }).click();
  const sent = page.locator(".sent-note");
  await expect(sent).toBeVisible();
  await expect(page.locator(".toast:not([data-leaving])")).toContainText("Moved to Applied");
  // At rest, and below everything that stays over the page.
  const top = () => sent.evaluate((note) => note.getBoundingClientRect().top);
  await expect
    .poll(async () => {
      const before = await top();
      await page.waitForTimeout(300);
      return before === (await top());
    })
    .toBe(true);
  expect(
    await sent.evaluate((note) => {
      const box = note.getBoundingClientRect();
      return [box.top + 2, box.bottom - 2].map((y) =>
        note.contains(document.elementFromPoint(box.left + 8, y))
      );
    })
  ).toEqual([true, true]);
});
