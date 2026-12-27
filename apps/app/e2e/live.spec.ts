import { ensureProfile, firstPass, profileIds, REWORDS } from "./agent";
import { claude, expect, type Page, test } from "./tailory";

/**
 * Open pages follow what is written elsewhere, by an agent in a terminal or in another tab, and
 * leave the person where they were. The commands and the server are the real ones.
 */

test.beforeEach(() => ensureProfile(claude));

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 720;
const bar = (page: Page) => page.getByRole("group", { name: "Changes to review" });
const card = (page: Page, company: string) =>
  page.locator(".board-card").filter({ has: page.getByRole("link", { name: company }) });

/** The page has had its chance to bring in what changed. */
const checksIn = async (page: Page) => {
  for (let times = 0; times < 2; times++) await page.waitForResponse("**/presence");
};

/** Goes to the application and answers what waits there, so that only what follows shows. */
const openApplication = async (page: Page, id: string) => {
  await page.goto(`/applications/${id}`);
  await expect(page.locator(".sheet canvas").first()).toBeVisible();
  if ((await bar(page).count()) > 0) {
    await bar(page).getByRole("button", { name: "Keep all" }).click();
    await expect(bar(page)).toHaveCount(0);
  }
};

const openProfile = async (page: Page, section = "basics") => {
  await page.goto(`/profile?sec=${section}`);
  await expect(page.locator(".preview__page canvas, .section-editor__fab").first()).toBeVisible();
  if ((await bar(page).count()) > 0) {
    await bar(page).getByRole("button", { name: "Keep all" }).click();
    await expect(bar(page)).toHaveCount(0);
  }
};

test("a new application and what happens to it show on the open board, and only its card is drawn", async ({
  page,
}, info) => {
  const other = `Harbour ${info.project.name}`;
  await claude.call("application create", { company: other, role: "Engineer" });
  await page.goto("/");
  await expect(card(page, other).locator("img")).toHaveCount(1);

  const drawn: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("getCardPrint")) drawn.push(request.postData() ?? "");
  });
  const company = `Lighthouse ${info.project.name}`;
  const made = await claude.call("application create", { company, role: "Engineer" });
  const { id } = made as { id: string };
  await expect(card(page, company).locator("img")).toHaveCount(1);
  const picture = await card(page, company).locator("img").getAttribute("src");

  // It prints the same as the one that is there, until it is tailored.
  expect(drawn).toEqual([]);

  const { work } = await profileIds(claude);
  await claude.call("application tailor", { id, exclude: [work("Cartwheel").id] });
  await expect(card(page, company).locator("img")).not.toHaveAttribute("src", picture as string);
  expect(drawn).toEqual([id]);

  // Moving a card changes nothing it prints.
  await claude.call("application update", { id, status: "applied" });
  await expect(page.locator('[data-column="applied"]').getByText(company)).toBeVisible();
  expect(drawn).toEqual([id]);
});

test("an agent's command goes ahead of the cards the board still has to draw", async ({
  page,
}, info) => {
  test.skip(info.project.name !== "desktop-light", "About the server, whatever the screen");
  const { profile } = await profileIds(claude);
  const lines = profile.work.flatMap((entry) => entry.highlights ?? []).slice(0, 20);
  for (const [at, line] of lines.entries()) {
    const made = await claude.call("application create", { company: `No ${at}`, role: "Engineer" });
    const { id } = made as { id: string };
    await claude.call("application tailor", { id, exclude: [line.id] });
  }
  await page.setViewportSize({ width: 1440, height: 4000 });
  await page.goto("/");
  await claude.call("application list");
  const pictures = page.locator(".board-card img");
  expect(await pictures.count()).toBeLessThan(lines.length);
  await expect(pictures).toHaveCount(lines.length);
});

test("tailoring shows on the open application, which stays where it was and keeps the notes being typed", async ({
  page,
}) => {
  const id = await firstPass(claude, { company: "Saltmarsh", role: "Engineer" });
  await openApplication(page, id);
  const notes = page.getByRole("textbox", { name: "Notes" });
  await notes.click();
  await notes.pressSequentially("Call Maria ");
  const at = await notes.boundingBox();

  const { work, bullet } = await profileIds(claude);
  await claude.call("application tailor", {
    id,
    reword: [
      { itemId: bullet(work("Cartwheel"), "Lead the web"), field: "text", text: REWORDS.lead },
    ],
  });
  await notes.pressSequentially("on Monday");
  await expect(bar(page)).toContainText("Claude Code reworded 1 line");
  await expect(page.locator("button[data-mark]")).toHaveCount(1);
  await expect(notes).toBeFocused();
  await expect(notes).toHaveValue("Call Maria on Monday");
  expect((await notes.boundingBox())?.y).toBe(at?.y);

  await page.reload();
  await expect(notes).toHaveValue("Call Maria on Monday");
  await expect(bar(page)).toContainText("Claude Code reworded 1 line");
});

/** Where the first `selector` is in every frame from here on. */
const watchTop = async (page: Page, selector: string) => {
  await page.evaluate((selector) => {
    const tops = new Set<number>();
    const look = () => {
      tops.add(Math.round(document.querySelector(selector)?.getBoundingClientRect().top ?? 0));
      requestAnimationFrame(look);
    };
    look();
    Object.assign(window, { tops });
  }, selector);
  return () => page.evaluate(() => [...(window as unknown as { tops: Set<number> }).tops]);
};

for (const from of [0, 300]) {
  test(`the resume stays where it is when changes come in, scrolled ${from}`, async ({ page }) => {
    const id = await firstPass(claude, { company: "Marram", role: "Engineer" });
    await openApplication(page, id);
    const { work, bullet } = await profileIds(claude);
    const reword = (start: string, text: string) =>
      claude.call("application tailor", {
        id,
        reword: [{ itemId: bullet(work("Cartwheel"), start), field: "text", text }],
      });
    await page.evaluate((top) => window.scrollTo(0, top), from);
    const tops = await watchTop(page, ".sheet");
    // The first brings the review bar, the second only its mark.
    await reword("Lead the web", REWORDS.lead);
    await expect(page.locator("button[data-mark]")).toHaveCount(1);
    await expect(bar(page)).toBeInViewport();
    await reword("Cut the checkout", REWORDS.bundle);
    await expect(page.locator("button[data-mark]")).toHaveCount(2);
    expect(await tops()).toHaveLength(1);
  });
}

for (const section of ["basics", "summary", "work"]) {
  test(`the section stays where it is when the first change comes in: ${section}`, async ({
    page,
  }) => {
    await openProfile(page, section);
    const tops = await watchTop(page, ".pane-head");
    await claude.call("profile update", { basics: { label: "Staff engineer" } });
    await expect(bar(page)).toBeAttached();
    expect(await tops()).toHaveLength(1);
  });
}

test("what the agent does waits while a change is being reviewed", async ({ page }) => {
  const id = await firstPass(claude, { company: "Tidewater", role: "Engineer" });
  await openApplication(page, id);
  await claude.call("application update", { id, role: "Staff engineer" });
  await page.getByRole("button", { name: "Changed the role" }).click();
  const popover = page.locator(".change-pop:popover-open");
  await expect(popover).toBeVisible();

  await claude.call("application update", {
    id,
    company: "Tidewater Group",
    role: "Lead engineer",
  });
  await checksIn(page);
  await expect(popover).toContainText("Staff engineer");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Tidewater");

  await page.keyboard.press("Escape");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Tidewater Group");
  await expect(bar(page)).toContainText("changed the company and the role");
});

test("saving the notes doesn't change the change that is open", async ({ page }) => {
  const id = await firstPass(claude, { company: "Spindrift", role: "Engineer" });
  await openApplication(page, id);
  await claude.call("application update", { id, role: "Staff engineer" });
  const chip = page.getByRole("button", { name: "Changed the role" });
  await expect(chip).toBeVisible();

  const { promise: released, resolve: release } = Promise.withResolvers<void>();
  await page.route("**/*changeApplication*", async (route) => {
    await released;
    await route.continue();
  });
  await page.getByRole("textbox", { name: "Notes" }).fill("Call Maria on Monday");
  await claude.call("application update", { id, role: "Lead engineer" });
  await chip.click();
  const popover = page.locator(".change-pop:popover-open");
  await expect(popover).toContainText("Staff engineer");
  const saved = page.waitForResponse("**/*changeApplication*");
  release();
  await saved;
  await checksIn(page);
  await expect(popover).toContainText("Staff engineer");
  await page.keyboard.press("Escape");
  await chip.click();
  await expect(popover).toContainText("Lead engineer");
});

test("a profile edit comes in around the row and the field that are open", async ({ page }) => {
  await openProfile(page, "work");
  await page.getByRole("button", { name: /^Senior frontend engineer/ }).click();
  const line = page.getByLabel("Line 1", { exact: true });
  await line.click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type(" Every day");
  const at = await line.boundingBox();

  const { work, bullet } = await profileIds(claude);
  await claude.call("profile update", {
    basics: { label: "Staff engineer" },
    change: [
      {
        id: bullet(work("Cartwheel"), "Cut the checkout"),
        fields: { text: "Cut the checkout bundle in half." },
      },
    ],
  });
  await page.keyboard.type(".");
  await expect(page.getByLabel("Line 2", { exact: true })).toHaveValue(
    "Cut the checkout bundle in half."
  );
  await expect(line).toBeFocused();
  await expect(line).toHaveValue(/ Every day\.$/);
  expect((await line.boundingBox())?.y).toBe(at?.y);
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await expect
    .poll(async () => (await profileIds(claude)).profile)
    .toMatchObject({
      basics: { label: "Staff engineer" },
      work: [
        {
          highlights: expect.arrayContaining([
            expect.objectContaining({ text: expect.stringMatching(/ Every day\.$/) }),
            expect.objectContaining({ text: "Cut the checkout bundle in half." }),
          ]),
        },
        {},
        {},
        {},
      ],
    });
});

for (const [name, key] of [
  ["Headline", "label"],
  ["Phone", "phone"],
] as const) {
  test(`an agent's ${name} doesn't replace the one being typed`, async ({ page }) => {
    await openProfile(page);
    const field = page.getByRole("textbox", { name });
    const typed = `Mine ${name}`;
    await field.fill(typed);
    await expect
      .poll(async () => (await claude.call("profile get")).profile)
      .toMatchObject({ basics: { [key]: typed } });
    await checksIn(page);

    await claude.call("profile update", {
      basics: { [key]: `Theirs ${name}`, location: { city: "Porto" } },
    });
    await checksIn(page);
    await expect(field).toHaveValue(typed);
    await field.blur();
    await expect(field).toHaveValue(`Theirs ${name}`);
    await expect(page.getByLabel("City")).toHaveValue("Porto");
  });
}

test("an agent's notes don't replace the notes being typed", async ({ page }) => {
  const id = await firstPass(claude, { company: "Sandbar", role: "Engineer" });
  await openApplication(page, id);
  const notes = page.getByRole("textbox", { name: "Notes" });
  await notes.fill("Call Maria on Monday");
  await expect
    .poll(() => claude.call("application get", { id }))
    .toMatchObject({ notes: "Call Maria on Monday" });
  await checksIn(page);

  await claude.call("application update", { id, notes: "Sam: 555 0100" });
  await checksIn(page);
  await expect(notes).toHaveValue("Call Maria on Monday");
  await notes.blur();
  await expect(notes).toHaveValue("Sam: 555 0100");
  await expect(bar(page)).toContainText("changed the notes");
});

for (const [choice, headline] of [
  ["Use yours", "Principal engineer"],
  ["Use theirs", "Staff engineer"],
] as const) {
  test(`when both change the same field, a dialog has both versions: ${choice}`, async ({
    page,
  }) => {
    await openProfile(page);
    const field = page.getByRole("textbox", { name: "Headline" });
    await field.fill("Principal engine");
    await claude.call("profile update", { basics: { label: "Staff engineer", phone: "555 0100" } });
    await field.pressSequentially("er");
    await page.getByLabel("City").fill("Porto");

    const dialog = page.getByRole("dialog", { name: "Claude Code changed the headline too" });
    await expect(dialog).toContainText("Principal engineer");
    await expect(dialog).toContainText("Staff engineer");
    // Escape puts it aside, with nothing lost.
    await page.keyboard.press("Escape");
    await expect(field).toHaveValue("Principal engineer");
    await page.locator(".toast--error").getByRole("button", { name: "Choose" }).click();
    await dialog.getByRole("button", { name: choice }).click();

    await expect(dialog).toBeHidden();
    await expect(field).toHaveValue(headline);
    await expect(page.getByLabel("Phone")).toHaveValue("555 0100");
    await expect(page.getByLabel("City")).toHaveValue("Porto");
    await expect
      .poll(async () => (await claude.call("profile get")).profile)
      .toMatchObject({
        basics: { label: headline, phone: "555 0100", location: { city: "Porto" } },
      });
  });
}

test("tailoring from the terminal shows in Tailor, around the line that is open", async ({
  page,
}) => {
  const id = await firstPass(claude, { company: "Kelp", role: "Engineer" });
  await page.goto(`/applications/${id}/tailor?sec=work`);
  await page.getByRole("button", { name: /^Senior frontend engineer/ }).click();
  const { work, bullet } = await profileIds(claude);
  const cartwheel = work("Cartwheel");
  const lines = page.locator(".tailor-line");
  await lines.first().getByRole("button").click();
  const box = page.getByRole("textbox", { name: "Line for this application" });
  await box.fill("Lead the web platform team");
  await claude.call("application tailor", {
    id,
    reword: [{ itemId: bullet(cartwheel, "Cut the checkout"), field: "text", text: "Cut it." }],
    exclude: [bullet(cartwheel, "Introduced visual")],
  });
  await box.pressSequentially(" of six.");
  await expect(box).toBeFocused();
  await expect(box).toHaveValue("Lead the web platform team of six.");
  await box.press("Enter");

  await expect(lines.nth(1)).toContainText("Cut it.");
  await expect(lines.nth(2).getByRole("checkbox")).not.toBeChecked();
  await expect(lines.first()).toContainText("Lead the web platform team of six.");
  await expect
    .poll(async () => (await claude.call("application get", { id })).tailoring)
    .toMatchObject({
      rewordings: expect.arrayContaining([
        expect.objectContaining({ text: "Cut it." }),
        expect.objectContaining({ text: "Lead the web platform team of six." }),
      ]),
    });
});

test("the theme changes in every open tab", async ({ page, context }) => {
  await page.goto("/settings");
  const other = await context.newPage();
  await other.goto("/settings");
  await page.getByRole("radio", { name: "Dark" }).check();
  await expect(other.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(other.getByRole("radio", { name: "Dark" })).toBeChecked();
  await page.getByRole("radio", { name: "System" }).check();
  await expect(other.locator("html")).not.toHaveAttribute("data-theme");
});

test("the next page waits until this one is saved", async ({ page }) => {
  test.skip(isPhone(page), "The same on a phone");
  await openProfile(page);
  await page.getByRole("textbox", { name: "Headline" }).fill("Principal engineer");
  await page.getByRole("link", { name: "Applications", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Applications" })).toBeVisible();
  expect((await claude.call("profile get")).profile).toMatchObject({
    basics: { label: "Principal engineer" },
  });
});
