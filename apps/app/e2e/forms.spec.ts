import { readFile } from "node:fs/promises";

import { connectAgent } from "./agent";
import { openImport } from "./helpers";
import { keepAll } from "./review";
import { expect, type Page, test } from "./test";

/** The entry forms: what they show first, what they suggest, and where a website goes. */

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 720;

const sidebar = (page: Page) => page.getByRole("navigation", { name: "Profile sections" });
const form = (page: Page) => page.locator(".entry-row__body");
const more = (page: Page) => form(page).locator("summary");

const role = (name: string, year: number, extra: Record<string, unknown> = {}) => ({
  position: name,
  name: `${name} company`,
  location: "Lisbon",
  startDate: `${year}-01`,
  endDate: `${year}-12`,
  highlights: [`Did the first thing as ${name}.`, `Did the second thing as ${name}.`],
  ...extra,
});
const ABOUT = {
  url: "https://example.com",
  description: "A company that makes things for people who fix other things. ".repeat(4).trim(),
  summary: "Ran the team that made them, from the first sketch to the last delivery. "
    .repeat(3)
    .trim(),
};

const RESUME = {
  basics: { name: "Ada Tester", email: "ada@example.com" },
  work: [
    role("Principal", 2024, ABOUT),
    role("Staff", 2022, ABOUT),
    role("Senior", 2020, ABOUT),
    role("Junior", 2018),
  ],
  languages: [{ language: "English", fluency: "Fluent" }],
};

/** Makes the profile what `resume` holds, the way a person imports a file. */
async function importResume(page: Page, resume: object = RESUME) {
  await page.goto("/profile");
  const byHand = page.getByRole("button", { name: "Fill it in by hand" });
  await openImport(page);
  // An empty profile takes the file at once; another is replaced.
  const empty = await byHand.isVisible();
  const dialog = page.getByRole("dialog", { name: "Import a resume" });
  await dialog.locator('input[type="file"]').setInputFiles({
    name: "resume.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(resume)),
  });
  await dialog.getByRole("button", { name: empty ? /^Import/ : "Replace my profile" }).click();
  await expect(dialog).toBeHidden();
}

async function openSection(page: Page, name: string) {
  await sidebar(page)
    .getByRole("link", { name: new RegExp(`^${name}`) })
    .click();
  await expect(page.locator("#pane-title")).toHaveText(name);
}

const openRow = (page: Page, name: string) =>
  page.locator(".entry-row__button").filter({ hasText: name }).first().click();

const saved = (page: Page) =>
  page.waitForResponse((response) => response.url().includes("saveProfileEdit"));

/** The words on the printed pages, from the PDF `tailory profile export` writes. */
async function printed(path: string) {
  await (await connectAgent("")).call("profile export", { output: path });
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const document = await pdfjs.getDocument({ data: new Uint8Array(await readFile(path)) }).promise;
  let text = "";
  for (let number = 1; number <= document.numPages; number++) {
    const { items } = await (await document.getPage(number)).getTextContent();
    text += `${items.map((item) => ("str" in item ? item.str : "")).join(" ")} `;
  }
  return text.replace(/\s+/g, " ");
}

const times = (text: string, part: string) => text.split(part).length - 1;

test.describe("a role's form", () => {
  test.beforeEach(async ({ page }) => importResume(page));

  test("shows the first bullet when the role opens, wherever the role is in the list", async ({
    page,
  }) => {
    for (const name of ["Principal", "Senior", "Junior", "Junior, then Principal"]) {
      // Each from the top of the list, with nothing open or scrolled.
      await page.goto("/profile?sec=work");
      for (const row of name.split(", then ")) await openRow(page, row);
      const bullet = form(page).getByLabel("Bullet 1", { exact: true });
      await expect(bullet).toBeInViewport({ ratio: 1 });
      // Clear of the bars that stay over the top of the form.
      const covered = () =>
        bullet.evaluate((element) => {
          const { x, y, width } = element.getBoundingClientRect();
          return !element.contains(document.elementFromPoint(x + width / 2, y + 2));
        });
      await expect.poll(covered).toBe(false);
      // On a narrow screen the Preview button floats over the foot of the form: clear of it too.
      const preview = page.getByRole("button", { name: /^Preview/ });
      if (await preview.isVisible()) {
        const [text, over] = [await bullet.boundingBox(), await preview.boundingBox()];
        expect((text?.y ?? 0) + (text?.height ?? 0)).toBeLessThanOrEqual(over?.y ?? 0);
      }
    }
  });

  test("folds what is edited less often under More, open when it holds text", async ({ page }) => {
    await openSection(page, "Experience");
    await openRow(page, "Junior");
    const link = form(page).getByLabel("Link", { exact: true });
    const about = form(page).getByLabel("About the company");
    await expect(about).toBeHidden();
    await expect(form(page).getByLabel("Summary")).toBeHidden();

    // Bullets come before More, on screen and for Tab.
    await form(page).getByRole("button", { name: "Add a bullet" }).focus();
    await page.keyboard.press("Tab");
    await expect(more(page)).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(about).toBeVisible();
    await page.keyboard.press("Tab");
    await expect(link).toBeFocused();

    // Opened by the person, it stays open for this role, empty as it is.
    await openRow(page, "Junior");
    await openRow(page, "Junior");
    await expect(about).toBeVisible();
    await openRow(page, "Principal");
    await expect(about).toHaveValue(ABOUT.description);

    // Emptying it doesn't fold it away.
    await about.fill("");
    await expect(about).toBeVisible();
  });

  test("opens More for what an agent writes into it", async ({ page }) => {
    await openSection(page, "Experience");
    await openRow(page, "Junior");
    await expect(form(page).getByLabel("Summary")).toBeHidden();

    const agent = await connectAgent("");
    const { profile } = (await agent.call("profile get")) as {
      profile: { work: { id: string; position: string }[] };
    };
    const id = profile.work.find((entry) => entry.position === "Junior")?.id;
    await agent.call("profile update", {
      change: [{ id, fields: { summary: "Written by the agent." } }],
    });
    await expect(form(page).getByLabel("Summary")).toHaveValue("Written by the agent.");
    await expect(form(page).getByLabel("Summary")).toBeVisible();
    await keepAll(page);
  });

  test("opens More for a change that waits there, even one that emptied it", async ({ page }) => {
    const agent = await connectAgent("");
    const { profile } = (await agent.call("profile get")) as {
      profile: { work: { id: string; position: string }[] };
    };
    const id = profile.work.find((entry) => entry.position === "Principal")?.id;
    await agent.call("profile update", {
      change: [{ id, fields: { url: "", description: "", summary: "" } }],
    });
    await openSection(page, "Experience");
    await expect(sidebar(page).getByRole("link", { name: /changes to review/ })).toHaveText(
      /^Experience/
    );

    await openRow(page, "Principal");
    const about = form(page).getByLabel("About the company");
    await expect(about).toHaveValue("");
    await expect(about).toBeVisible();
    // Closed by the person, it stays closed until the role is opened again.
    await more(page).click();
    await expect(about).toBeHidden();
    await openRow(page, "Principal");
    await openRow(page, "Principal");
    await expect(about).toBeVisible();

    await keepAll(page);
    await openRow(page, "Principal");
    await openRow(page, "Principal");
    await expect(about).toBeHidden();
  });
});

test.describe("languages", () => {
  test.beforeEach(async ({ page }) => importResume(page));

  test("take any language at any level, as typed, and print it", async ({ page }, testInfo) => {
    await openSection(page, "Languages");
    await page.getByRole("button", { name: "Add language" }).click();
    const dialog = page.getByRole("dialog", { name: "Add language" });
    const language = dialog.getByRole("combobox", { name: "Language" });
    const level = dialog.getByRole("combobox", { name: "Level" });
    await language.pressSequentially("Brazilian Sign Language");
    await level.pressSequentially("Can read contracts, B2+");
    // Enter adds it: nothing was picked from a list, so nothing is put in its place.
    const added = saved(page);
    await level.press("Enter");
    await expect(dialog).toBeHidden();
    await added;
    await expect(page.locator(".entry-row__sub").last()).toHaveText("Can read contracts, B2+");
    expect(await printed(testInfo.outputPath("added.pdf"))).toContain(
      "Brazilian Sign Language (Can read contracts, B2+)"
    );

    await page.reload();
    await openRow(page, "Brazilian Sign Language");
    const written = form(page).getByRole("combobox", { name: "Level" });
    await expect(written).toHaveValue("Can read contracts, B2+");
    const edited = saved(page);
    await written.press("End");
    await written.pressSequentially(" (2026)");
    await edited;
    await page.reload();
    await openRow(page, "Brazilian Sign Language");
    await expect(written).toHaveValue("Can read contracts, B2+ (2026)");
  });

  test("suggest names and levels to the keyboard and to a finger", async ({ page }) => {
    await openSection(page, "Languages");
    await openRow(page, "English");
    const language = form(page).getByRole("combobox", { name: "Language" });
    const level = form(page).getByRole("combobox", { name: "Level" });
    const options = page.getByRole("option");

    await language.fill("");
    await language.pressSequentially("Portu");
    await expect(options).toHaveText(["Portuguese"]);
    await expect(language).toHaveValue("Portu");
    await language.press("ArrowDown");
    await language.press("Enter");
    await expect(language).toHaveValue("Portuguese");
    await expect(options).toHaveCount(0);

    // A level already there doesn't narrow the levels on offer.
    await level.press("ArrowDown");
    await expect(options).toHaveText([
      "Native",
      "Fluent",
      "Professional",
      "Conversational",
      "Basic",
    ]);
    // Escape closes the list and leaves the row open.
    await level.press("Escape");
    await expect(options).toHaveCount(0);
    await expect(level).toBeVisible();
    await level.press("Tab");
    await expect(options).toHaveCount(0);

    // Text that matches nothing closes the list; either arrow brings the whole of it back.
    await level.fill("Reading only");
    await expect(options).toHaveCount(0);
    await level.press("ArrowUp");
    await expect(options).toHaveCount(5);
    await level.press("Escape");
    await expect(level).toHaveValue("Reading only");

    if (isPhone(page)) await level.tap();
    else await level.click();
    const native = page.getByRole("option", { name: "Native" });
    if (isPhone(page)) {
      expect((await native.boundingBox())?.height).toBeGreaterThanOrEqual(44);
      await native.tap();
    } else await native.click();
    await expect(level).toHaveValue("Native");
    await expect(options).toHaveCount(0);
  });
});

test.describe("a website", () => {
  const field = (page: Page) => page.getByLabel("Website", { exact: true });
  const links = (page: Page) => page.getByRole("textbox", { name: /^Link \d/ });

  test("that only the links have shows in the Website field, and prints once", async ({
    page,
  }, testInfo) => {
    await importResume(page, {
      ...RESUME,
      basics: {
        ...RESUME.basics,
        profiles: [
          { network: "GitHub", url: "https://github.com/ada" },
          { url: "https://ada.example.net" },
        ],
      },
    });
    await expect(field(page)).toHaveValue("https://ada.example.net");
    await expect(links(page)).toHaveCount(1);
    expect(times(await printed(testInfo.outputPath("link.pdf")), "ada.example.net")).toBe(1);

    // Edited there, it stays the link it was, after GitHub on the page.
    const edited = saved(page);
    await field(page).fill("https://ada.example.org");
    await edited;
    const text = await printed(testInfo.outputPath("edited.pdf"));
    expect(times(text, "ada.example.org")).toBe(1);
    expect(text.indexOf("github.com/ada")).toBeLessThan(text.indexOf("ada.example.org"));
    await page.reload();
    await expect(field(page)).toHaveValue("https://ada.example.org");
    await expect(links(page)).toHaveCount(1);

    // A site of the person's own typed under Links doesn't jump away from them.
    await page.getByRole("button", { name: "Add link" }).click();
    await links(page).last().pressSequentially("ada.example.blog");
    await expect(links(page)).toHaveCount(2);
    await expect(links(page).last()).toBeFocused();
  });

  test("typed in the browser stays as typed where a link has the same address", async ({
    page,
  }) => {
    await importResume(page, {
      ...RESUME,
      basics: {
        ...RESUME.basics,
        url: "https://ada.example.net/blog",
        profiles: [{ url: "https://ada.example.net" }],
      },
    });
    // On the way to another page of the site, the address is the link's for a moment.
    await field(page).fill("ada.example.net");
    const paused = saved(page);
    await field(page).press("End");
    await field(page).pressSequentially("/");
    await paused;
    await expect(links(page)).toHaveCount(1);
    const edited = saved(page);
    await field(page).pressSequentially("cv");
    await edited;
    await expect(field(page)).toHaveValue("ada.example.net/cv");
    await expect(links(page)).toHaveValue("https://ada.example.net");
  });

  test("put in both places by an import or an agent shows once and prints once", async ({
    page,
  }, testInfo) => {
    await importResume(page, {
      ...RESUME,
      basics: {
        ...RESUME.basics,
        url: "https://www.linkedin.com/in/ada",
        profiles: [{ network: "LinkedIn", url: "https://linkedin.com/in/ada" }],
      },
    });
    await expect(links(page)).toHaveCount(1);
    await expect(field(page)).toHaveValue("");
    expect(times(await printed(testInfo.outputPath("imported.pdf")), "linkedin.com/in/ada")).toBe(
      1
    );

    const agent = await connectAgent("");
    await agent.call("profile update", {
      basics: {
        url: "ada.example.net",
        profiles: [{ url: "https://linkedin.com/in/ada" }, { url: "https://ada.example.net/" }],
      },
    });
    await expect(field(page)).toHaveValue("https://ada.example.net");
    await expect(links(page)).toHaveCount(1);
    expect(times(await printed(testInfo.outputPath("agent.pdf")), "ada.example.net")).toBe(1);
    await keepAll(page);
  });
});

test("an empty section has one add button", async ({ page }) => {
  await importResume(page);
  // Nothing is in it, so the side bar doesn't list it: its address opens it all the same.
  await page.goto("/profile?sec=certificates");
  await expect(page.getByRole("button", { name: "Add certificate" })).toHaveCount(1);
});

test("the side bar, the form and the page name sections alike", async ({ page }, testInfo) => {
  await importResume(page, {
    ...RESUME,
    volunteer: [role("Mentor", 2021, { organization: "Code Club" })],
    certificates: [{ name: "First aid", date: "2023-01" }],
  });
  const text = (await printed(testInfo.outputPath("headings.pdf"))).toLowerCase();
  for (const name of ["Experience", "Volunteer", "Certifications"]) {
    await openSection(page, name);
    // The whole word: "Volunteering" is another heading.
    expect(text).toMatch(new RegExp(`\\b${name.toLowerCase()}\\b`));
  }
});
