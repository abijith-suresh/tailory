import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { PROFILE, runCommand } from "./agent";
import { openImport } from "./helpers";
import { expect, type Page, test } from "./test";

/**
 * Word and PDF files through the real readers, in the built app. Who made each file is in
 * src/lib/import/fixtures/README.md.
 */

const fixtures = join(import.meta.dirname, "..", "src", "lib", "import", "fixtures");

// The readers don't depend on the screen, so one project is enough.
test.skip(({ viewport }) => (viewport?.width ?? 0) < 720, "Reading a file is the same on a phone");

// The other specs share this profile and only write it when it has no work.
test.beforeAll(() => runCommand("Claude", "profile update", { replace: PROFILE }));
test.afterAll(() => runCommand("Claude", "profile update", { replace: PROFILE }));

type Upload = string | { name: string; mimeType: string; buffer: Buffer };

async function chooseFile(page: Page, file: Upload) {
  await page.goto("/profile");
  await openImport(page);
  const dialog = page.getByRole("dialog", { name: "Import a resume" });
  await dialog.locator('input[type="file"]').setInputFiles(file);
  return dialog;
}

type Entry = Record<string, unknown> & { highlights?: { text: string }[] };
type Profile = Record<string, Entry[]> & { basics: Record<string, unknown> };

/** Imports a fixture and reads back the profile it saved, with all its text in one string. */
async function importResume(page: Page, name: string) {
  const dialog = await chooseFile(page, join(fixtures, name));
  await expect(dialog.getByText(`Found in ${basename(name)}`)).toBeVisible();
  await dialog.getByRole("button", { name: "Replace my profile" }).click();
  await expect(dialog).toBeHidden();

  const { profile } = (await runCommand("Claude", "profile get")) as { profile: Profile };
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

for (const name of ["libreoffice.docx", "libreoffice.pdf", "chromium.pdf"]) {
  test(`${name} comes in whole, as one job`, async ({ page }) => {
    const { profile, text } = await importResume(page, name);

    for (const sentence of SENTENCES) expect(text).toContain(sentence);
    expect(profile.work).toHaveLength(1);
    expect(profile.work[0]).toMatchObject({
      startDate: "Mar 2022",
      endDate: "Present",
      summary: "Owned the payments platform and mentored four engineers across two teams.",
      highlights: [
        { text: "Cut checkout latency by 40 percent." },
        { text: "Led a team of six engineers." },
        {
          text: "Built the design system that twelve product teams now share across the web and mobile apps.",
        },
      ],
    });
    expect(profile.education).toHaveLength(1);
    expect(profile.projects).toHaveLength(1);
  });
}

/** The store writes months short, and LaTeX prints its own apostrophe. */
const plain = (json: string) =>
  JSON.parse(json.replaceAll("’", "'").replace(/"([A-Z][a-z]{2})[a-z]+ (\d{4})"/g, '"$1 $2"'));

const people = plain(readFileSync(join(fixtures, "layouts", "people.json"), "utf8"));

/** Whether the profile holds these details, and in each section these entries and no others. */
function expectProfile(profile: Profile, { basics = {}, ...sections }: Partial<Profile>) {
  expect(profile.basics).toMatchObject(basics);
  for (const [section, entries] of Object.entries(sections as Record<string, Entry[]>)) {
    const expected = entries.map(({ highlights, ...entry }) => ({
      ...entry,
      ...(highlights ? { highlights: highlights.map((text) => ({ text })) } : {}),
    }));
    expect(profile[section]).toHaveLength(entries.length);
    expect(profile[section]).toMatchObject(expected);
  }
}

/** Who each file in layouts/ is about, and the section it leaves out. */
for (const [name, person, ...without] of [
  ["browser-print.pdf", "nurse"],
  ["web-app-sidebar.pdf", "developer"],
  ["web-app-grid.pdf", "chef"],
  ["google-docs-style.pdf", "marketer", "volunteer"],
  ["latex-article.pdf", "graduate"],
  ["latex-moderncv.pdf", "researcher", "publications"],
  ["latex-two-column.pdf", "nurse"],
  ["word-headings.docx", "researcher"],
  ["word-headings.pdf", "researcher"],
  ["word-table-columns.docx", "chef"],
  ["word-table-columns.pdf", "chef"],
  ["word-plain.docx", "marketer", "volunteer"],
  ["word-plain.pdf", "marketer", "volunteer"],
] as const) {
  test(`layouts/${name} puts every entry and sentence where it belongs`, async ({ page }) => {
    const imported = await importResume(page, join("layouts", name));
    const profile: Profile = plain(JSON.stringify(imported.profile));

    const { basics, skills, ...sections } = people[person];
    const { location, ...header } = basics;
    if (name === "latex-moderncv.pdf") delete header.summary;
    if (person === "marketer") {
      // No field fits "Beyond Work", so the summary keeps it.
      expect(profile.basics.summary).toMatch(/^beyond work$/im);
      const kept = [header.summary, ...sections.volunteer.flatMap(Object.values)].flat();
      for (const words of kept) expect(profile.basics.summary).toContain(words);
      delete header.summary;
    }
    // A plain list of skills is one group without a name, which the JSON leaves out.
    if (skills) {
      expect(profile.skills).toMatchObject([{ keywords: skills }]);
      expect(profile.skills?.[0]).not.toHaveProperty("name");
    }
    for (const section of without) delete sections[section];
    for (const [section, entries] of Object.entries<Entry[]>(sections))
      sections[section] = entries.map(({ location, authors, ...entry }) => entry);
    expectProfile(profile, { basics: header, ...sections });
  });
}

const resumes = plain(readFileSync(join(fixtures, "resumes", "expected.json"), "utf8"));

for (const [name, { message, text = [], ...expected }] of Object.entries<
  Partial<Profile> & { message?: string; text?: string[] }
>(resumes)) {
  test(`resumes/${name} reads as expected.json says`, async ({ page }) => {
    if (message) {
      const dialog = await chooseFile(page, join(fixtures, "resumes", name));
      await expect(dialog.getByText(message)).toBeVisible();
      return;
    }
    const imported = await importResume(page, join("resumes", name));
    expectProfile(plain(JSON.stringify(imported.profile)), expected);
    for (const words of text) expect(imported.text.replaceAll("’", "'")).toContain(words);
  });
}

test("Word layouts keep tabbed headings, tables and named links", async ({ page }) => {
  const { profile } = await importResume(page, "word-layout.docx");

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
  expect(profile.work[0]?.highlights).toHaveLength(3);
  // The file breaks this line by hand.
  expect(profile.work[1]?.highlights).toMatchObject([{ text: "Shipped the first mobile app." }]);
  expect(profile.education).toMatchObject([
    {
      institution: "University of Porto",
      studyType: "BSc Computer Science",
      startDate: "2014",
      endDate: "2017",
    },
  ]);
  expect(profile.skills).toMatchObject([{ name: "Languages", keywords: ["TypeScript", "Go"] }]);
});

test("a file that holds no resume, or too much, leaves the profile alone", async ({ page }) => {
  // Chromium writes these PDFs itself: a scan with only a watermark, and one far too long.
  const printer = await page.context().newPage();
  const print = async (html: string) => {
    await printer.setContent(html);
    return { name: "scan.pdf", mimeType: "application/pdf", buffer: await printer.pdf() };
  };

  for (const [file, message] of [
    [await print("<p>Page 1 of 1</p>"), "scan.pdf has no resume details"],
    [
      await print("<p style='break-after: page'>Page</p>".repeat(21)),
      "scan.pdf has too many pages",
    ],
    [
      { name: "cv.docx", mimeType: "", buffer: readFileSync(join(fixtures, "resume.html")) },
      "cv.docx isn’t a readable Word file",
    ],
    [
      { name: "cv.docx", mimeType: "", buffer: Buffer.from("PK\u0003\u0004 not a zip") },
      "cv.docx looks damaged",
    ],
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
  await expect(dialog.getByText("work.keywords")).toBeVisible();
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
  const { profile } = (await runCommand("Claude", "profile get")) as { profile: Profile };
  expect(profile.work[0]).toMatchObject({ location: "Hamburg", description: "Series B fintech" });
});
