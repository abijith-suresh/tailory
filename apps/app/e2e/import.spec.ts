import { readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, type Page, test } from "@playwright/test";

import { PROFILE, runCommand } from "./agent";

/**
 * Word and PDF files through the real readers, in the built app. Who made each file is in
 * src/lib/import/fixtures/README.md.
 */

const fixtures = join(import.meta.dirname, "..", "src", "lib", "import", "fixtures");

// The readers don't depend on the screen or the colours, so one project is enough.
test.skip(({ viewport }) => (viewport?.width ?? 0) < 720, "Reading a file is the same on a phone");
test.skip(({ colorScheme }) => colorScheme === "dark", "Reading a file is the same in the dark");

// The other specs share this profile and only write it when it has no work.
test.afterAll(() => runCommand("Claude", "update_profile", { replace: PROFILE }));

type Upload = string | { name: string; mimeType: string; buffer: Buffer };

async function chooseFile(page: Page, file: Upload) {
  await page.goto("/profile?import");
  const dialog = page.getByRole("dialog", { name: "Import a resume" });
  await dialog.locator('input[type="file"]').setInputFiles(file);
  return dialog;
}

type Entry = Record<string, unknown> & { highlights?: { text: string }[] };
type Profile = Record<string, Entry[]> & { basics: Record<string, unknown> };

/** Imports a fixture and reads back the profile it saved, with all its text in one string. */
async function importResume(page: Page, name: string) {
  const dialog = await chooseFile(page, join(fixtures, name));
  await expect(dialog.getByText(`Found in ${name}`)).toBeVisible();
  await dialog.getByRole("button", { name: "Replace my profile" }).click();
  await expect(dialog).toBeHidden();

  const { profile } = (await runCommand("Claude", "get_profile")) as { profile: Profile };
  const strings: string[] = [];
  JSON.stringify(profile, (key, value) => {
    if (typeof value === "string" && key !== "id") strings.push(value);
    return value;
  });
  return { profile, text: strings.join("\n").replace(/[ \n]+/g, " ") };
}

/** Every line of resume.html, which the LibreOffice and Chromium files were made from. */
const SENTENCES = [
  "Maya Fernandes",
  "Senior Engineer",
  "maya@example.com",
  "+351 912 000 418",
  "Lisbon",
  "Engineer with nine years of building accessible product interfaces for millions of people, mostly in payments and travel.",
  "Acme Corp",
  "Mar 2022",
  "Owned the payments platform and mentored four engineers across two teams.",
  "Cut checkout latency by 40 percent.",
  "Led a team of six engineers.",
  "Built the design system that twelve product teams now share across the web and mobile apps.",
  "University of Porto",
  "BSc Computer Science",
  "Graduated with first class honours.",
  "TypeScript",
  "React",
  "Designing and running large scale usability research programmes",
  "Tidepool",
  "A small static site generator.",
  "Used by 300 people each month.",
  "https://github.com/maya/tidepool",
];

const SUMMARY = "Owned the payments platform and mentored four engineers across two teams.";
const BULLETS = [
  "Cut checkout latency by 40 percent.",
  "Led a team of six engineers.",
  "Built the design system that twelve product teams now share across the web and mobile apps.",
];

for (const [name, summary, bullets] of [
  ["libreoffice.docx", SUMMARY, BULLETS],
  ["libreoffice.pdf", SUMMARY, BULLETS],
  // Chromium draws list dots as shapes, so this PDF has no bullet to read: the lines stay with
  // their job, one under the other.
  ["chromium.pdf", [SUMMARY, ...BULLETS].join("\n"), []],
] as const) {
  test(`${name} comes in whole, as one job`, async ({ page }) => {
    const { profile, text } = await importResume(page, name);

    for (const sentence of SENTENCES) expect(text).toContain(sentence);
    expect(profile.work).toHaveLength(1);
    expect(profile.work[0]).toMatchObject({ startDate: "Mar 2022", endDate: "Present", summary });
    expect(profile.work[0]?.highlights?.map((line) => line.text) ?? []).toEqual(bullets);
    expect(profile.education).toHaveLength(1);
    expect(profile.projects).toHaveLength(1);
  });
}

test("Word layouts keep tabbed headings, tables and named links", async ({ page }) => {
  const { profile, text } = await importResume(page, "word-layout.docx");

  expect(profile.basics).toMatchObject({
    name: "Maya Fernandes",
    label: "Senior Engineer",
    profiles: [{ url: "https://linkedin.com/in/maya" }],
  });
  expect(profile.work).toMatchObject([
    {
      position: "Senior Engineer",
      name: "Acme Corp",
      startDate: "Mar 2022",
      endDate: "Present",
      summary: "Owned the payments platform.",
    },
    { position: "Engineer", name: "Globex", startDate: "2019", endDate: "2022" },
  ]);
  expect(profile.work.map((job) => job.highlights?.length)).toEqual([3, 1]);
  expect(profile.education).toMatchObject([
    {
      institution: "University of Porto",
      studyType: "BSc Computer Science",
      startDate: "2014",
      endDate: "2017",
    },
  ]);
  expect(profile.skills).toMatchObject([{ name: "Languages", keywords: ["TypeScript", "Go"] }]);
  expect(text).toContain("Shipped the first mobile app.");
});

test("a file that holds no resume, or too much, leaves the profile alone", async ({ page }) => {
  // Chromium writes these PDFs itself: a scan with only a watermark, and one far too long.
  const printer = await page.context().newPage();
  const print = async (html: string) => {
    await printer.setContent(html);
    return { name: "scan.pdf", mimeType: "application/pdf", buffer: await printer.pdf() };
  };

  for (const [file, message] of [
    [await print("<p>Page 1 of 1</p>"), "No resume details were found"],
    [await print("<p style='break-after: page'>Page</p>".repeat(21)), "too many pages"],
    [
      { name: "cv.docx", mimeType: "", buffer: readFileSync(join(fixtures, "resume.html")) },
      "valid DOCX",
    ],
    [{ name: "cv.docx", mimeType: "", buffer: Buffer.from("PK\u0003\u0004 not a zip") }, "damaged"],
  ] as const) {
    const dialog = await chooseFile(page, file);
    await expect(dialog.getByText(message)).toBeVisible();
  }
});

test("a role's location and description from JSON Resume can be edited", async ({ page }) => {
  const resume = {
    basics: { name: "Maya Fernandes" },
    work: [
      {
        name: "Acme Corp",
        position: "Senior Engineer",
        location: "Berlin",
        description: "Series B fintech",
        startDate: "2022-03",
        keywords: ["not kept"],
      },
    ],
  };
  const dialog = await chooseFile(page, {
    name: "resume.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(resume)),
  });
  await expect(dialog.getByText("work[].keywords")).toBeVisible();
  await dialog.getByRole("button", { name: "Replace my profile" }).click();
  await expect(dialog).toBeHidden();

  await page.goto("/profile?sec=work");
  await expect(page.locator(".entry-row__when")).toHaveText("Mar 2022 – Present");
  await page.getByRole("button", { name: /Senior Engineer/ }).click();
  const row = page.locator(".entry-row--open");
  await expect(row.getByLabel("About the company")).toHaveValue("Series B fintech");

  const saved = page.waitForResponse((response) => response.url().includes("saveProfileEdit"));
  await row.getByLabel("Location", { exact: true }).fill("Hamburg");
  await saved;
  const { profile } = (await runCommand("Claude", "get_profile")) as { profile: Profile };
  expect(profile.work[0]).toMatchObject({ location: "Hamburg", description: "Series B fintech" });
});
