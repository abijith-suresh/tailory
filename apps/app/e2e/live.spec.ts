import { join } from "node:path";

import { ensureProfile, firstPass, profileIds, REWORDS } from "./agent";
import { holdSaves, openImport } from "./helpers";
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

/** Answers what waits on the page. The bar goes at once; the toast says that the answer is in. */
const keepAll = async (page: Page) => {
  if ((await bar(page).count()) === 0) return;
  await bar(page).getByRole("button", { name: "Keep all" }).click();
  await expect(bar(page)).toHaveCount(0);
  await expect(page.locator(".toast", { hasText: "Kept Claude Code’s changes" })).toBeVisible();
};

/** Goes to the application and answers what waits there, so that only what follows shows. */
const openApplication = async (page: Page, id: string) => {
  await page.goto(`/applications/${id}`);
  await expect(page.locator(".sheet canvas").first()).toBeVisible();
  await keepAll(page);
};

const openProfile = async (page: Page, section = "basics") => {
  await page.goto(`/profile?sec=${section}`);
  await expect(page.locator(".preview__page canvas, .section-editor__fab").first()).toBeVisible();
  await keepAll(page);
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
  await expect(bar(page)).toContainText("Claude Code reworded 1 bullet");
  await expect(page.locator("button[data-mark]")).toHaveCount(1);
  await expect(notes).toBeFocused();
  await expect(notes).toHaveValue("Call Maria on Monday");
  expect((await notes.boundingBox())?.y).toBe(at?.y);

  await page.reload();
  await expect(notes).toHaveValue("Call Maria on Monday");
  await expect(bar(page)).toContainText("Claude Code reworded 1 bullet");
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
    // On a phone the bar scrolls away with what is over the resume.
    if (isPhone(page) && from > 0) await expect(bar(page)).toBeAttached();
    else await expect(bar(page)).toBeInViewport();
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
    const tops = await watchTop(page, "[data-still]");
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
  await expect(bar(page)).toContainText("Changed the company");
});

test("saving the notes doesn't change the change that is open", async ({ page }) => {
  const id = await firstPass(claude, { company: "Spindrift", role: "Engineer" });
  await openApplication(page, id);
  await claude.call("application update", { id, role: "Staff engineer" });
  const chip = page.getByRole("button", { name: "Changed the role" });
  await expect(chip).toBeVisible();

  const release = await holdSaves(page);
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
  await expect(page.locator(".bar__detail")).toHaveText("Lead engineer");
  await chip.click();
  await expect(popover).toContainText("Lead engineer");
});

test("a profile edit comes in around the row and the field that are open", async ({ page }) => {
  await openProfile(page, "work");
  await page.getByRole("button", { name: /^Senior frontend engineer/ }).click();
  const line = page.getByLabel("Bullet 1", { exact: true });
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
  await expect(page.getByLabel("Bullet 2", { exact: true })).toHaveValue(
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
    await expect(page.getByLabel("City")).toHaveValue("Porto");
    await expect(field).toHaveValue(typed);
    await expect(field).toBeFocused();
    await field.blur();
    await expect(field).toHaveValue(`Theirs ${name}`);
  });
}

for (const leave of ["the field", "the window"]) {
  test(`with the caret in the notes, all but the notes comes in, and they do after leaving ${leave}`, async ({
    page,
  }) => {
    const id = await firstPass(claude, { company: `Sandbar ${leave}`, role: "Engineer" });
    await openApplication(page, id);
    const notes = page.getByRole("textbox", { name: "Notes" });
    await notes.fill("Call Maria on Monday");
    await expect
      .poll(() => claude.call("application get", { id }))
      .toMatchObject({ notes: "Call Maria on Monday" });
    await checksIn(page);

    const { work, bullet } = await profileIds(claude);
    await claude.call("application tailor", {
      id,
      reword: [
        { itemId: bullet(work("Cartwheel"), "Lead the web"), field: "text", text: REWORDS.lead },
      ],
    });
    await claude.call("application update", {
      id,
      notes: "Sam: 555 0100",
      status: "interviewing",
    });
    await expect(bar(page)).toContainText(/(Added|Changed) the notes/);
    await expect(page.getByRole("button", { name: /^Claude Code reworded:/ })).toBeVisible();
    await expect(page.locator("main > .bar")).toContainText("Interviewing");
    await expect(notes).toHaveValue("Call Maria on Monday");
    await expect(notes).toBeFocused();

    // It has the rest already, so it doesn't ask for it on every check.
    let asked = 0;
    page.on("request", (request) => {
      if (request.url().includes("getApplicationPageView")) asked++;
    });
    await checksIn(page);
    if (leave === "the field") await notes.blur();
    // Playwright always says that a page's window has the focus.
    else await page.evaluate(() => Object.assign(document, { hasFocus: () => false }));
    await expect(notes).toHaveValue("Sam: 555 0100");
    expect(asked).toBe(0);
  });
}

test("an answer from before a save doesn't bring the older notes back", async ({ page }) => {
  const id = await firstPass(claude, { company: "Eelgrass", role: "Engineer" });
  await openApplication(page, id);
  const { promise: released, resolve: release } = Promise.withResolvers<void>();
  const late = Promise.withResolvers<void>();
  await page.route(
    "**/*getApplicationPageView*",
    async (route) => {
      const response = await route.fetch();
      late.resolve();
      await released;
      await route.fulfill({ response });
    },
    { times: 1 }
  );
  const notes = page.getByRole("textbox", { name: "Notes" });
  await notes.fill("Call");
  await late.promise;

  await claude.call("application update", { id, role: "Staff engineer" });
  await notes.fill("Call Maria");
  const saved = page.waitForResponse("**/*changeApplication*");
  await notes.blur();
  await saved;
  await page.evaluate(() => {
    const shown = new Set<string>();
    const look = () => {
      shown.add(document.querySelector<HTMLTextAreaElement>("#job-notes")?.value ?? "");
      requestAnimationFrame(look);
    };
    look();
    Object.assign(window, { shown });
  });
  release();
  await expect(page.locator(".bar__detail")).toHaveText("Staff engineer");
  await checksIn(page);
  const shown = () => [...(window as unknown as { shown: Set<string> }).shown];
  expect(await page.evaluate(shown)).toEqual(["Call Maria"]);
});

test("a save whose answer was lost doesn't ask about the person's own text", async ({
  page,
  pageErrors,
}) => {
  await openProfile(page);
  await page.route(
    "**/*saveProfileEdit*",
    async (route) => {
      await route.fetch();
      await route.abort();
    },
    { times: 1 }
  );
  const headline = page.getByRole("textbox", { name: "Headline" });
  await headline.fill("Principal engine");
  await expect(page.locator(".toast--error")).toContainText("It’s only in this tab for now.");
  await claude.call("profile update", { basics: { location: { city: "Porto" } } });
  await headline.pressSequentially("er");
  await expect
    .poll(async () => (await claude.call("profile get")).profile)
    .toMatchObject({ basics: { label: "Principal engineer", location: { city: "Porto" } } });
  await expect(page.locator(".toast--error")).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByLabel("City")).toHaveValue("Porto");
  await expect(headline).toHaveValue("Principal engineer");
  expect(pageErrors.splice(0)).toEqual(["Failed to load resource: net::ERR_FAILED"]);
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
    const release = await holdSaves(page, "saveProfileEdit");
    await field.fill("Principal engineer");
    await page.getByLabel("City").fill("Porto");
    await claude.call("profile update", { basics: { label: "Staff engineer", phone: "555 0100" } });
    release();

    const dialog = page.getByRole("dialog", { name: "Claude Code changed the headline too" });
    await expect(dialog).toContainText("Principal engineer");
    await expect(dialog).toContainText("Staff engineer");
    // Escape puts it aside, with nothing lost, and the next edit says again that it waits.
    await page.keyboard.press("Escape");
    await expect(field).toHaveValue("Principal engineer");
    const aside = page.locator(".toast--error", { hasText: "What you wrote isn’t saved." });
    await aside.getByRole("button", { name: "Dismiss" }).click();
    await expect(aside).toHaveCount(0);
    await page.getByLabel("Region").fill("Norte");
    await aside.getByRole("button", { name: "Choose" }).click();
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

test("what is typed in a list saves as it is typed, and an agent's list doesn't replace it", async ({
  page,
}) => {
  await openProfile(page, "skills");
  await page.getByRole("button", { name: /^Languages/ }).click();
  const field = page.getByRole("textbox", { name: "Skills", exact: true });
  await field.fill("Go, , Rust,");
  const { profile } = await profileIds(claude);
  const id = profile.skills?.[0]?.id as string;
  const skills = async () => (await claude.call("profile get")).profile;
  await expect.poll(skills).toMatchObject({ skills: [{ keywords: ["Go", "Rust"] }, {}, {}] });

  // A comma too many holds nothing else back.
  await claude.call("profile update", {
    change: [{ id: profile.skills?.[1]?.id, fields: { name: "Tooling" } }],
  });
  await expect(page.getByRole("button", { name: /^Tooling/ })).toBeVisible();
  await expect(field).toHaveValue("Go, , Rust,");

  await claude.call("profile update", { change: [{ id, fields: { keywords: ["COBOL"] } }] });
  await checksIn(page);
  await expect(field).toHaveValue("Go, , Rust,");
  await field.blur();
  await expect(field).toHaveValue("COBOL");
});

test("an import waits for the answer to what both changed", async ({ page }) => {
  await openProfile(page);
  const field = page.getByRole("textbox", { name: "Headline" });
  const release = await holdSaves(page, "saveProfileEdit");
  await field.fill("Principal engineer");
  await claude.call("profile update", { basics: { label: "Director" } });
  release();
  const question = page.getByRole("dialog", { name: "Claude Code changed the headline too" });
  await expect(question).toBeVisible();
  await page.keyboard.press("Escape");

  await openImport(page);
  const dialog = page.getByRole("dialog", { name: "Import a resume" });
  await dialog
    .locator('input[type="file"]')
    .setInputFiles(join(import.meta.dirname, "fixtures/short.json"));
  await dialog.getByRole("button", { name: "Replace my profile" }).click();
  await question.getByRole("button", { name: "Use yours" }).click();
  await expect(question).toBeHidden();
  await expect(field).toHaveValue("Principal engineer");
  await expect
    .poll(async () => (await claude.call("profile get")).profile)
    .toMatchObject({ basics: { label: "Principal engineer" } });
  await dialog.getByRole("button", { name: "Close" }).click();
});

for (const choice of ["Use yours", "Use theirs"] as const) {
  test(`when both change the notes, a dialog has both versions: ${choice}`, async ({ page }) => {
    const id = await firstPass(claude, { company: `Shingle ${choice}`, role: "Engineer" });
    await openApplication(page, id);
    const notes = page.getByRole("textbox", { name: "Notes" });
    const release = await holdSaves(page);
    await notes.fill("Call Maria");
    await claude.call("application update", { id, notes: "Sam: 555 0100" });
    release();

    const dialog = page.getByRole("dialog", { name: "Claude Code changed the notes too" });
    await expect(dialog).toContainText("Call Maria");
    await expect(dialog).toContainText("Sam: 555 0100");
    // Put aside, it is said again as long as someone types into it.
    await page.keyboard.press("Escape");
    const aside = page.locator(".toast--error", { hasText: "What you wrote isn’t saved." });
    await aside.getByRole("button", { name: "Dismiss" }).click();
    await expect(aside).toHaveCount(0);
    await notes.press("ControlOrMeta+End");
    await notes.pressSequentially(" soon");
    await aside.getByRole("button", { name: "Choose" }).click();
    await dialog.getByRole("button", { name: choice }).click();

    const kept = choice === "Use yours" ? "Call Maria soon" : "Sam: 555 0100";
    await expect(notes).toHaveValue(kept);
    await expect(aside).toHaveCount(0);
    await expect.poll(() => claude.call("application get", { id })).toMatchObject({ notes: kept });
  });
}

test("text an agent cleared isn't written over without asking, and theirs is gone on from", async ({
  page,
}) => {
  const id = await firstPass(claude, { company: "Samphire", role: "Engineer" });
  await claude.call("application update", { id, notes: "Sam: 555 0100" });
  await openApplication(page, id);
  const notes = page.getByRole("textbox", { name: "Notes" });
  const dialog = page.getByRole("dialog", { name: "Claude Code changed the notes too" });
  const clash = async (typed: string, theirs: string) => {
    const release = await holdSaves(page);
    await notes.fill(typed);
    await claude.call("application update", { id, notes: theirs });
    release();
    await expect(dialog).toContainText(typed);
  };
  await clash("Call Sam", "");
  await expect(dialog).toContainText("Nothing");
  expect(await claude.call("application get", { id })).not.toHaveProperty("notes");
  await dialog.getByRole("button", { name: "Use yours" }).click();
  await expect
    .poll(() => claude.call("application get", { id }))
    .toMatchObject({ notes: "Call Sam" });

  await page.unrouteAll();
  await clash("Call Maria", "Sam: 555 0100");
  await dialog.getByRole("button", { name: "Use theirs" }).click();
  await expect(notes).toBeFocused();
  await page.keyboard.type(" today");
  await expect(notes).toHaveValue("Sam: 555 0100 today");
});

for (const [where, path, name, field] of [
  ["the notes", "", "Notes", "notes"],
  ["the job", "/tailor?sec=job", "Role", "role"],
] as const) {
  test(`older text put back after a choice isn't written over without asking: ${where}`, async ({
    page,
  }) => {
    const id = await firstPass(claude, { company: `Kelp ${field}`, role: "Engineer" });
    await claude.call("application update", { id, [field]: "First" });
    await page.goto(`/applications/${id}${path}`);
    const box = page.getByRole("textbox", { name });
    const dialog = page.getByRole("dialog", { name: `Claude Code changed the ${field} too` });
    await expect(box).toHaveValue("First");
    // The page doesn't hear by itself of what comes next.
    await page.route("**/presence", () => {});
    const release = await holdSaves(page);
    await box.fill("Mine");
    await claude.call("application update", { id, [field]: "Theirs" });
    release();
    await dialog.getByRole("button", { name: "Use theirs" }).click();
    await expect(box).toHaveValue("Theirs");

    await claude.call("application update", { id, [field]: "First" });
    await box.fill("Mine again");
    await expect(dialog).toContainText("First");
    expect(await claude.call("application get", { id })).toMatchObject({ [field]: "First" });
  });
}

test("a line an agent put back to the profile's words isn't reworded without asking", async ({
  page,
}) => {
  const id = await firstPass(claude, { company: "Dulse", role: "Engineer" });
  const { profile, work, bullet } = await profileIds(claude);
  const itemId = bullet(work("Cartwheel"), "Lead the web");
  const words = profile.work
    .flatMap(({ highlights }) => highlights ?? [])
    .find((line) => line.id === itemId)?.text as string;
  const reword = (text: string) =>
    claude.call("application tailor", { id, reword: [{ itemId, field: "text", text }] });
  await reword("Led the platform.");
  await page.goto(`/applications/${id}/tailor?sec=work`);
  await page.getByRole("button", { name: /^Senior frontend engineer/ }).click();
  const line = page.locator(".tailor-line").first();
  await expect(line).toContainText("Led the platform.");
  await line.getByRole("button").click();
  const box = page.getByRole("textbox", { name: "Bullet for this application" });
  await box.fill("Led six people.");
  await reword(words);
  await box.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Claude Code changed this bullet too" });
  await expect(dialog).toContainText(words);
  await dialog.getByRole("button", { name: "Use theirs" }).click();
  await expect(line).toContainText(words);
});

test("when both change the job or a line in Tailor, a dialog has both versions", async ({
  page,
}) => {
  const id = await firstPass(claude, { company: "Cockle", role: "Engineer" });
  const dialog = page.getByRole("dialog");
  await page.goto(`/applications/${id}/tailor?sec=job`);
  let release = await holdSaves(page);
  await page.getByLabel("Company").fill("Cockle Ltd");
  await claude.call("application update", { id, company: "Cockle Group" });
  release();
  await expect(dialog).toContainText("Claude Code changed the company too");
  await expect(dialog).toContainText("Cockle Ltd");
  await dialog.getByRole("button", { name: "Use theirs" }).click();
  await expect(page.getByLabel("Company")).toHaveValue("Cockle Group");

  await page.goto(`/applications/${id}/tailor?sec=work`);
  await page.getByRole("button", { name: /^Senior frontend engineer/ }).click();
  const { work, bullet } = await profileIds(claude);
  const line = page.locator(".tailor-line").first();
  await page.unrouteAll();
  release = await holdSaves(page);
  await line.getByRole("button").click();
  const box = page.getByRole("textbox", { name: "Bullet for this application" });
  await box.fill("Led six people.");
  await box.press("Enter");
  await claude.call("application tailor", {
    id,
    reword: [
      {
        itemId: bullet(work("Cartwheel"), "Lead the web"),
        field: "text",
        text: "Led the platform.",
      },
    ],
  });
  release();
  await expect(dialog).toContainText("Claude Code changed this bullet too");
  await expect(dialog).toContainText("Led the platform.");
  await dialog.getByRole("button", { name: "Use yours" }).click();
  await expect(line).toContainText("Led six people.");
  await expect
    .poll(() => claude.call("application get", { id }))
    .toMatchObject({
      company: "Cockle Group",
      tailoring: {
        rewordings: expect.arrayContaining([expect.objectContaining({ text: "Led six people." })]),
      },
    });
});

test("wording typed in a change isn't saved over newer wording unseen", async ({ page }) => {
  const id = await firstPass(claude, { company: "Bladderwrack", role: "Engineer" });
  await openApplication(page, id);
  const { work, bullet } = await profileIds(claude);
  const itemId = bullet(work("Cartwheel"), "Lead the web");
  const reword = (text: string) =>
    claude.call("application tailor", { id, reword: [{ itemId, field: "text", text }] });
  await reword("Led the web platform.");
  await page.locator("button[data-mark]").click();
  const popover = page.locator(".change-pop:popover-open");
  await popover.getByRole("button", { name: "Edit" }).click();
  await popover.getByRole("textbox").fill("Led six people.");
  await reword("Led the platform team.");
  await popover.getByRole("button", { name: "Save" }).click();
  await expect(page.locator(".toast--error")).toContainText("Claude Code changed this bullet too.");
  await expect(popover.getByRole("textbox")).toHaveValue("Led six people.");
  await popover.getByRole("button", { name: "Save" }).click();
  await expect
    .poll(async () => (await claude.call("application get", { id })).tailoring)
    .toMatchObject({
      rewordings: expect.arrayContaining([expect.objectContaining({ text: "Led six people." })]),
    });
});

test("wording of a line that is gone stays on the page, which can be left without it", async ({
  page,
}) => {
  const id = await firstPass(claude, { company: "Driftwood", role: "Engineer" });
  await page.goto(`/applications/${id}/tailor?sec=work`);
  await page.getByRole("button", { name: /^Senior frontend engineer/ }).click();
  const { work, bullet } = await profileIds(claude);
  const line = page.locator(".tailor-line").first();
  await line.getByRole("button").click();
  const box = page.getByRole("textbox", { name: "Bullet for this application" });
  await box.fill("Led six people.");
  await claude.call("profile update", { remove: [bullet(work("Cartwheel"), "Lead the web")] });
  await box.press("Enter");
  const refused = page.locator(".toast--error");
  await expect(refused).toContainText("That bullet isn't in your profile any more.");
  await expect(refused.getByRole("button", { name: "Try again" })).toHaveCount(0);
  await checksIn(page);
  await expect(line).toContainText("Led six people.");

  await page.locator(".bar__back").click();
  await refused.getByRole("button", { name: "Leave without saving" }).click();
  await expect(page).toHaveURL(new RegExp(`/applications/${id}$`));
});

test("notes for an application that was deleted don't hold the person on its page", async ({
  page,
  context,
}) => {
  const id = await firstPass(claude, { company: "Wrack", role: "Engineer" });
  await openApplication(page, id);
  const release = await holdSaves(page);
  const notes = page.getByRole("textbox", { name: "Notes" });
  await notes.fill("Call Maria");
  const other = await context.newPage();
  await other.goto(`/applications/${id}`);
  await other.getByRole("button", { name: "More actions" }).click();
  await other.getByRole("menuitem", { name: "Delete application" }).click();
  await other.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
  await expect(other).toHaveURL(/\/$/);
  await other.close();
  release();

  const refused = page.locator(".toast--error");
  await expect(refused).toContainText("This application no longer exists.");
  await page.locator(".bar__back").click();
  await refused.getByRole("button", { name: "Leave without saving" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Applications" })).toBeVisible();
});

test("notes that are too long say so, and save once they are shorter", async ({ page }) => {
  const id = await firstPass(claude, { company: "Barnacle", role: "Engineer" });
  await openApplication(page, id);
  const notes = page.getByRole("textbox", { name: "Notes" });
  await notes.fill("x".repeat(20_001));
  const refused = page.locator(".toast--error");
  await expect(refused).toContainText("Notes can be up to 20,000 characters.");
  await notes.fill("Call Maria");
  await expect(refused).toHaveCount(0);
  await expect
    .poll(() => claude.call("application get", { id }))
    .toMatchObject({ notes: "Call Maria" });
});

test("a section moves once, also when the answer is lost and the page sends it again", async ({
  page,
  pageErrors,
}) => {
  const id = await firstPass(claude, { company: "Kittiwake", role: "Engineer" });
  await page.goto(`/applications/${id}/tailor?sec=skills`);
  await page.route(
    "**/*changeApplication*",
    async (route) => {
      await route.fetch();
      await route.abort();
    },
    { times: 1 }
  );
  await page.getByRole("button", { name: "Move Skills up the page" }).click();
  const titles = page.locator(".section-editor__sections a");
  const moved = await titles.allTextContents();
  await page.locator(".toast--error").getByRole("button", { name: "Try again" }).click();
  await expect(page.locator(".toast--error")).toHaveCount(0);
  await page.reload();
  await expect(titles).toHaveText(moved);
  expect(pageErrors.splice(0)).toEqual(["Failed to load resource: net::ERR_FAILED"]);
});

test("moving a section keeps the order an agent gave the others", async ({ page }) => {
  const id = await firstPass(claude, { company: "Turnstone", role: "Engineer" });
  type Got = { tailoring: { sectionOrder: string[] } };
  const order = async () =>
    ((await claude.call("application get", { id })) as Got).tailoring.sectionOrder;
  await claude.call("application tailor", {
    id,
    sectionOrder: ["summary", "work", "projects", "education", "skills"],
  });
  await page.goto(`/applications/${id}/tailor?sec=skills`);
  const release = await holdSaves(page);
  await page.getByRole("button", { name: "Move Skills up the page" }).click();
  await claude.call("application tailor", {
    id,
    sectionOrder: ["projects", "summary", "work", "education", "skills"],
  });
  release();
  await expect
    .poll(async () => (await order()).slice(0, 5))
    .toEqual(["projects", "summary", "work", "skills", "education"]);
});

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
  const box = page.getByRole("textbox", { name: "Bullet for this application" });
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
