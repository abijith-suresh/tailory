import { firstPass, NORTHWIND, PROFILE, secondPass } from "./agent";
import { bar, keepAll } from "./review";
import { claude, expect, type Page, test } from "./tailory";

/**
 * One application's page: the resume first and the job beside it, one main button whatever state
 * it is in, its details and dates, and coming back to where you were.
 */

const LONG = {
  company: "Allgemeine Elektricitäts- und Donaudampfschifffahrtsgesellschaft mbH & Co. KG",
  role: "Principal staff frontend platform engineer, design systems and developer experience",
};
const POSTING = Array.from(
  { length: 60 },
  (_, line) => `${line + 1}. You have built fast, accessible interfaces and can say how.`
).join("\n");

test.beforeEach(() => claude.call("profile update", { replace: PROFILE }));

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 720;
const toast = (page: Page) => page.locator(".toast:not([data-leaving])");
const get = (id: string) => claude.call("application get", { id });
const day = (date: unknown) => String(date).slice(0, 10);
const update = (id: string, input: Record<string, unknown>) =>
  claude.call("application update", { id, ...input });

const create = async (job: Record<string, unknown> = NORTHWIND) =>
  ((await claude.call("application create", job)) as { id: string }).id;

const drawn = async (page: Page) => {
  await expect(page.locator(".sheet canvas").first()).toBeVisible();
};
const open = async (page: Page, id: string) => {
  await page.goto(`/applications/${id}`);
  await drawn(page);
};

/** The main buttons on the page. A dialog has its own, over it. */
const mains = (page: Page) => page.locator("main .button--primary:visible");
const settled = async (page: Page) => {
  if ((await bar(page).count()) > 0) await keepAll(page);
};

// ── What the page says ──────────────────────────────────────────────────────────────────────────

test("an archived application says so beside its status", async ({ page }) => {
  const id = await create();
  await open(page, id);
  const status = page.locator(".status-pill");
  await expect(status).not.toContainText("Archived");
  await update(id, { archived: true });
  await expect(status.locator(".tag")).toHaveText("Archived");
  await expect(status).toHaveAttribute("aria-label", "Status: Drafting, archived");
});

test("the bar over a resume that won't fit reads as one text", async ({ page }) => {
  const id = await firstPass(claude, NORTHWIND, { autoFit: false });
  await open(page, id);
  await keepAll(page);
  const words = page.locator(".stage-bar--over .stage-bar__text");
  await expect(words).toHaveText(/over 1 page\. Tightening won’t fit it\.$/);
  // From the end of the first sentence to the start of the second: a space, or a new line.
  const apart = await words.evaluate((text) => {
    const first = text.querySelector("b") as HTMLElement;
    const rest = document.createRange();
    rest.setStartAfter(first);
    rest.setEndAfter(first.parentElement?.lastChild as Node);
    const [end, start] = [first.getBoundingClientRect(), rest.getClientRects()[0] as DOMRect];
    return start.top < end.bottom - 2
      ? start.left - end.right
      : start.left - text.getBoundingClientRect().left;
  });
  expect(apart).toBeLessThan(8);
});

// ── The resume first ─────────────────────────────────────────────────────────────────────────────

test("starts with the resume, and has the job beside it or under it", async ({ page }) => {
  const id = await firstPass(claude, { ...NORTHWIND, jobDescription: POSTING });
  const top = async () =>
    (await page.locator(".sheet").first().boundingBox())?.y ?? Number.POSITIVE_INFINITY;
  const sideways = () =>
    page.evaluate(() => {
      const root = document.scrollingElement as Element;
      return root.scrollWidth - root.clientWidth;
    });
  for (const width of isPhone(page) ? [390, 360] : [1440, 1024, 1023, 768]) {
    await page.setViewportSize({ width, height: 900 });
    await open(page, id);
    const [sheet, job] = await Promise.all(
      [
        page.locator(".sheet").first(),
        page.getByRole("complementary", { name: "Job details" }),
      ].map((element) => element.boundingBox())
    );
    if (!sheet || !job) throw new Error("The resume and the job aren't there");
    if (width >= 1024) {
      expect(await top()).toBeLessThanOrEqual(200);
      expect(job.x).toBeGreaterThanOrEqual(sheet.x + sheet.width);
      expect(job.y).toBeLessThan(sheet.y);
    } else expect(job.y).toBeGreaterThan(sheet.y + sheet.height);
    expect(await sideways()).toBe(0);
  }
  if (isPhone(page)) return;

  // Whatever is over the resume, and nothing but the review bar or the over bar is.
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, id);
  await keepAll(page);
  await expect(page.locator(".stage-bar--over")).toBeVisible();
  expect(await top()).toBeLessThanOrEqual(200);
  await update(id, { status: "applied" });
  await open(page, id);
  expect(await top()).toBeLessThanOrEqual(200);

  // The job stays while the resume scrolls, and a long description scrolls in it.
  const notes = page.getByRole("textbox", { name: "Notes" });
  const before = await notes.boundingBox();
  await page.evaluate(() => window.scrollTo(0, 700));
  expect(await notes.boundingBox()).toEqual(before);
  await page.getByRole("button", { name: "Show all" }).click();
  await notes.scrollIntoViewIfNeeded();
  await expect(notes).toBeInViewport();
  expect(await page.evaluate(() => window.scrollY)).toBe(700);
});

// ── One main button ──────────────────────────────────────────────────────────────────────────────

test("has one main button in every state, for what comes next", async ({ page }) => {
  const id = await create();
  await open(page, id);
  await settled(page);
  await expect(mains(page)).toHaveText(["Tailor"]);

  // With a page target it is tailored.
  await page.getByRole("radio", { name: "3", exact: true }).check({ force: true });
  await expect(mains(page)).toHaveText(["Download PDF"]);
  await page.getByRole("radio", { name: "1", exact: true }).check({ force: true });
  await expect(mains(page)).toHaveText([/^(Tighten to fit|Choose what to leave out)$/]);

  // An agent's changes come before all of it, until the last is answered.
  await secondPass(claude, id);
  // Both of its changes are in: Keep covers what the page shows, and leaves what comes after.
  await expect(bar(page)).toContainText(/reworded 3 .*left out 2|left out 2 .*reworded 3/);
  await expect(mains(page)).toHaveText(["Review"]);
  await bar(page).getByRole("button", { name: "Review" }).click();
  await expect(mains(page)).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(mains(page)).toHaveCount(1);
  await bar(page)
    .getByRole("button", { name: /^Keep( all)?$/ })
    .click();
  await expect(mains(page)).toHaveText([/^(Tighten to fit|Choose what to leave out)$/]);

  const choose = async (label: string) => {
    await page.locator(".status-pill").click();
    await page.getByRole("menuitemcheckbox", { name: label, exact: true }).click();
    await expect(toast(page)).toContainText("Moved to");
  };
  await choose("Applied");
  await expect(mains(page)).toHaveText(["Download PDF"]);
  await choose("Interviewing");
  await expect(mains(page)).toHaveText(["Download PDF"]);
  await choose("Rejected");
  await expect(mains(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Download PDF" })).toBeEnabled();

  // Put away, it has none, even where a draft runs over.
  await choose("Drafting");
  await expect(mains(page)).toHaveText([/^(Tighten to fit|Choose what to leave out)$/]);
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Archive" }).click();
  await expect(toast(page)).toContainText("Archived");
  await expect(mains(page)).toHaveCount(0);
});

for (const [where, path] of [
  ["on the page", ""],
  ["in Tailor", "/tailor"],
] as const) {
  test(`choosing the page fit ${where} moves nothing under the pointer`, async ({ page }) => {
    // Its words come and go, and get longer: it fits, is over, and fits once tightened.
    const id = await firstPass(claude, NORTHWIND, { autoFit: false, extraCuts: true });
    for (const width of isPhone(page) ? [390] : [1440, 1024, 768]) {
      await page.setViewportSize({ width, height: 900 });
      const inTailor = path !== "";
      await page.goto(`/applications/${id}${path}`);
      if (inTailor && width < 1024) await page.locator(".section-editor__fab").click();
      await drawn(page);
      if (!inTailor) await settled(page);
      const label = (pages: string) =>
        page.locator(".segmented label, .segmented__option").filter({ hasText: pages }).first();
      const tighten = page.getByRole("switch", { name: "Tighten" });
      // A new application has no target, and so no switch.
      await label("1").click();
      await expect(tighten).toBeVisible();
      await label("1").scrollIntoViewIfNeeded();
      // The drawer comes to rest.
      await page.waitForTimeout(400);
      const places = async () => {
        const controls = [label("Any"), label("1"), label("3")];
        if (await tighten.isVisible()) controls.push(tighten);
        const boxes = controls.map((control) => control.boundingBox());
        return (await Promise.all(boxes)).map((box) => [box?.x ?? 0, box?.y ?? 0]);
      };
      let before = await places();
      const said = page.locator(inTailor ? ".fit-readout__text" : ".job__fit-result");
      const over = inTailor ? /lines? over 1 page$/ : "";
      for (const [press, words] of [
        [() => label("3").click(), "Fits on 3 pages"],
        [() => label("1").click(), over],
        [() => tighten.click({ force: true }), "Fits on 1 page"],
        [() => tighten.click({ force: true }), over],
        // The target goes, and comes back.
        [() => label("Any").click(), /^\d pages?$/],
        [() => label("1").click(), over],
      ] as const) {
        await press();
        await expect(said).toHaveText(words);
        // The pages are drawn for it too.
        await page.waitForTimeout(250);
        // The window scrolls by whole pixels, so what it holds can be off by a part of one.
        const now = await places();
        // Each that is there both times. The switch isn't, without a target.
        const moved = now
          .slice(0, before.length)
          .flatMap((at, index) =>
            at.map((value, axis) => Math.abs(value - (before[index]?.[axis] ?? 0)))
          );
        expect(Math.max(...moved), `${width}${path}`).toBeLessThanOrEqual(1);
        before = now;
      }
    }
  });
}

// ── Tailor ───────────────────────────────────────────────────────────────────────────────────────

test("Tailor names the job over the sections, and downloads what it shows", async ({ page }) => {
  const id = await create(LONG);
  await page.goto(`/applications/${id}/tailor`);
  const title = page.getByRole("heading", { level: 1 });
  await expect(title).toHaveText(LONG.company);
  const side = page.locator(".pane--side");
  await expect(side.locator(".bar__detail")).toHaveText(LONG.role);
  const [head, role, first] = await Promise.all(
    [
      side.locator(".bar"),
      side.locator(".bar__detail"),
      side.locator(".sidenav__link").first(),
    ].map((element) => element.boundingBox())
  );
  if (!head || !role || !first) throw new Error("The side bar isn't there");
  expect(role.x + role.width).toBeLessThanOrEqual(head.x + head.width);
  // As far from the first row's words as the rows are from each other, or more.
  const words = first.y + (first.height - 20) / 2;
  expect(words - (role.y + role.height)).toBeGreaterThanOrEqual(12);

  const download = page.getByRole("button", { name: "Download PDF" });
  if ((page.viewportSize()?.width ?? 0) < 1024) {
    await expect(download).toBeHidden();
    await page.locator(".section-editor__fab").click();
  }
  await expect(
    page.locator(".preview").getByRole("button", { name: "Download PDF" })
  ).toBeVisible();
  await expect(download).toHaveCount(1);
  const file = page.waitForEvent("download");
  await download.click();
  expect((await file).suggestedFilename()).toMatch(/\.pdf$/);
  if ((page.viewportSize()?.width ?? 0) < 1024)
    await page.locator(".section-editor__close").click();
  await page.getByRole("link", { name: "Back to the application" }).click();
  await expect(page).toHaveURL(new RegExp(`/applications/${id}$`));
});

// ── On a phone ───────────────────────────────────────────────────────────────────────────────────

test("the page's buttons take two rows on a phone, and none is cut", async ({ page }) => {
  test.skip(!isPhone(page), "a wide window has them in one row");
  const id = await create();
  const interview = await create();
  await update(interview, { status: "interviewing", offer: true });
  const over = await firstPass(claude, NORTHWIND, { autoFit: false });
  const buttons = page.locator(
    ".pane--desk > .bar .button, .stage-bar--over .button, .stage-bar--over .stage-bar__text"
  );
  const cut = () =>
    buttons.evaluateAll((all) =>
      all
        .filter((button) => {
          const { left, right } = button.getBoundingClientRect();
          return button.scrollWidth > button.clientWidth || left < 0 || right > innerWidth;
        })
        .map((button) => button.textContent)
    );
  for (const [application, count] of [
    [id, 4],
    [interview, 3],
  ] as const) {
    for (const width of [390, 360]) {
      await page.setViewportSize({ width, height: 844 });
      await open(page, application);
      const boxes = await page
        .locator(".pane--desk > .bar .button")
        .evaluateAll((all) => all.map((button) => button.getBoundingClientRect().toJSON()));
      expect(boxes).toHaveLength(count);
      expect(new Set(boxes.map(({ top }) => Math.round(top))).size).toBe(2);
      for (const box of boxes) expect(box.height).toBeGreaterThanOrEqual(44);
      expect(await cut()).toEqual([]);
    }
  }
  const session = await page.context().newCDPSession(page);
  await session.send("Page.setFontSizes", { fontSizes: { standard: 32 } });
  for (const application of [id, interview, over]) {
    await open(page, application);
    await settled(page);
    expect(await cut()).toEqual([]);
  }
});

// ── The details ──────────────────────────────────────────────────────────────────────────────────

const details = (page: Page) => page.getByRole("dialog", { name: "Edit details" });
const field = (page: Page, name: string) => details(page).locator(`input[name="${name}"]`);
const save = (page: Page) => details(page).getByRole("button", { name: "Save" }).click();
const edit = async (page: Page) => {
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Edit details" }).click();
  await expect(details(page)).toBeVisible();
};

const CLOSED = {
  status: "closed",
  outcome: "rejected",
  appliedAt: "2026-03-02",
  closedAt: "2026-03-20",
};

test("the details are corrected on the page, and a wrong date is refused by its field", async ({
  page,
}) => {
  const id = await create();
  await open(page, id);
  // While drafting there is no date to correct.
  await edit(page);
  await expect(details(page).locator("input")).toHaveCount(3);
  await page.keyboard.press("Escape");
  await update(id, { status: "applied" });
  await open(page, id);
  await edit(page);
  await expect(details(page).locator("input[type=date]")).toHaveCount(1);
  await page.keyboard.press("Escape");

  await update(id, CLOSED);
  await open(page, id);
  await edit(page);
  await expect(field(page, "appliedAt")).toHaveValue("2026-03-02");
  await field(page, "closedAt").fill("2026-03-01");
  await save(page);
  const refused = field(page, "closedAt");
  await expect(refused).toHaveAttribute("aria-invalid", "true");
  await expect(refused).toBeFocused();
  await expect(refused).toHaveAccessibleDescription(
    "The closed date, 1 Mar 2026, is before the applied date, 2 Mar 2026."
  );
  await field(page, "closedAt").fill("2999-01-01");
  await expect(refused).not.toHaveAttribute("aria-invalid", "true");
  await save(page);
  await expect(refused).toHaveAccessibleDescription(/is in the future/);
  expect(day((await get(id)).closedAt)).toBe("2026-03-20");

  await field(page, "closedAt").fill("2026-04-01");
  await field(page, "company").fill("Northwind Traders");
  await save(page);
  await expect(details(page)).toBeHidden();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Northwind Traders");
  await expect(page.locator(".job__dates")).toContainText("Closed1 Apr 2026");
  await toast(page).getByRole("button", { name: "Undo" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(NORTHWIND.company);
  await expect(page.locator(".job__dates")).toContainText("Closed20 Mar 2026");

  // Clearing one says what that does. Half typed it isn't cleared, and what was typed stays.
  await edit(page);
  await field(page, "closedAt").focus();
  await page.keyboard.press("Backspace");
  await expect(details(page).getByText(/clears the date/)).toHaveCount(0);
  await field(page, "closedAt").fill("");
  await expect(details(page).getByText("This clears the date.")).toBeVisible();
  await save(page);
  await expect(details(page)).toBeHidden();
  await expect(page.locator(".job__dates")).not.toContainText("Closed");
  const cleared = await get(id);
  expect(cleared.status).toBe("closed");
  expect(cleared.closedAt ?? null).toBeNull();
});

test("a card's menu edits the same details", async ({ page }) => {
  const id = await create({ company: "Harbour Labs", role: "Engineer" });
  await update(id, CLOSED);
  await page.goto("/");
  const card = page.locator(`[data-flip-key="${id}"]`);
  const editCard = async (name: string) => {
    await card.getByRole("button", { name: `Actions for ${name}` }).click();
    await page.getByRole("menuitem", { name: "Edit details" }).click();
    await expect(details(page)).toBeVisible();
  };
  await editCard("Harbour Labs");
  await expect(field(page, "appliedAt")).toHaveValue("2026-03-02");
  await field(page, "appliedAt").fill("2026-02-01");
  await field(page, "company").fill("Harbour Bank");
  await save(page);
  await expect(card).toContainText("Harbour Bank");
  await expect.poll(async () => day((await get(id)).appliedAt)).toBe("2026-02-01");
  await editCard("Harbour Bank");
  await expect(field(page, "appliedAt")).toHaveValue("2026-02-01");
  await page.keyboard.press("Escape");
  await toast(page).getByRole("button", { name: "Undo" }).click();
  await expect(card).toContainText("Harbour Labs");
  await expect.poll(async () => day((await get(id)).appliedAt)).toBe("2026-03-02");
});

test("a field someone else changed meanwhile asks which to keep", async ({ page }) => {
  const id = await create();
  await update(id, CLOSED);
  const clash = async (keep: string) => {
    await update(id, { appliedAt: "2026-03-02", role: "Engineer" });
    await open(page, id);
    await edit(page);
    await update(id, { appliedAt: "2026-03-05" });
    await field(page, "appliedAt").fill("2026-03-09");
    await field(page, "role").fill("Lead engineer");
    await save(page);
    const asked = page.getByRole("dialog", { name: "Claude Code changed the applied date too" });
    await expect(asked).toContainText("9 Mar 2026");
    await expect(asked).toContainText("5 Mar 2026");
    expect(day((await get(id)).appliedAt)).toBe("2026-03-05");
    await asked.getByRole("button", { name: keep }).click();
    await expect(details(page)).toBeHidden();
    const { appliedAt, role } = await get(id);
    return [day(appliedAt), role];
  };
  expect(await clash("Use theirs")).toEqual(["2026-03-05", "Lead engineer"]);
  expect(await clash("Use yours")).toEqual(["2026-03-09", "Lead engineer"]);
});

for (const timezoneId of ["Pacific/Kiritimati", "Pacific/Midway"]) {
  test.describe(`in ${timezoneId}`, () => {
    test.use({ timezoneId });

    test("a move is on the person's own day", async ({ page }) => {
      const id = await create();
      await open(page, id);
      await page.locator(".status-pill").click();
      await page.getByRole("menuitemcheckbox", { name: "Applied" }).click();
      await expect(toast(page)).toContainText("Moved to Applied");
      const here = await page.evaluate(() => new Date().toLocaleDateString("en-CA"));
      expect(day((await get(id)).appliedAt)).toBe(here);
      await edit(page);
      await expect(field(page, "appliedAt")).toHaveValue(here);
      // Today is no day to come, wherever that is.
      await field(page, "appliedAt").fill("2026-03-02");
      await save(page);
      await expect(details(page)).toBeHidden();
      await expect(page.locator(".job__dates")).toContainText("Applied2 Mar 2026");
    });
  });
}

// ── Coming back ──────────────────────────────────────────────────────────────────────────────────

test("comes back to where you were from Tailor and Profile, and with Back", async ({ page }) => {
  const id = await create({ ...NORTHWIND, jobDescription: POSTING });
  await open(page, id);
  await page.getByRole("button", { name: "Show all" }).click();
  await page.waitForTimeout(300);
  const scroll = () =>
    page.evaluate(() => [
      Math.round(window.scrollY),
      Math.round(document.querySelector(".pane--aside")?.scrollTop ?? 0),
    ]);
  await page.evaluate(() => {
    window.scrollTo(0, 640);
    document.querySelector(".pane--aside")?.scrollTo(0, 300);
  });
  const before = await scroll();
  expect(before).toEqual(isPhone(page) ? [640, 0] : [640, 300]);
  const isBack = async () => {
    await expect(page).toHaveURL(new RegExp(`/applications/${id}$`));
    await drawn(page);
    await expect(page.getByRole("button", { name: "Show less" })).toBeAttached();
    await expect.poll(scroll).toEqual(before);
    // It stays there once everything is in.
    await page.waitForTimeout(500);
    expect(await scroll()).toEqual(before);
  };
  // The link is out of view by now; going there by it would scroll.
  const go = (link: string) => page.locator(link).first().dispatchEvent("click");

  await go(".bar a[href$='/tailor']");
  await expect(page.locator(".tailor")).toBeVisible();
  await page.getByRole("link", { name: "Back to the application" }).click();
  await isBack();

  await go(".bar a[href$='/tailor']");
  await expect(page.locator(".tailor")).toBeVisible();
  await page.goBack();
  await isBack();

  await go(".app-header a[href='/profile']");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Profile");
  await page.goBack();
  await isBack();

  // From its card it is opened anew.
  await go(".app-header a[href='/']");
  await page.locator(`[data-flip-key="${id}"] .board-card__link`).click();
  await drawn(page);
  await expect(page.getByRole("button", { name: "Show all" })).toBeAttached();
  await page.waitForTimeout(300);
  expect(await scroll()).toEqual([0, 0]);
});
