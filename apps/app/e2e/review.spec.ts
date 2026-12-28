import {
  COMMAND_NAMES,
  type CommandName,
  isServerCommand,
  PROFILE_FIELDS,
} from "../src/shared/commands";
import { fieldsOf, PROFILE, profileIds, runCommand } from "./agent";
import { expect, type Page, test } from "./test";

/**
 * Reviewing what agents changed. For every command that writes, each thing it can change is changed
 * by the real command, found on the page, and undone there: all at once, then one by one.
 */

const AGENT = "Claude Code";
const claude = (command: CommandName, input: Record<string, unknown> = {}) =>
  runCommand(AGENT, command, input);
const agent = { call: claude, close: async () => {} };

const bar = (page: Page) => page.getByRole("group", { name: "Changes to review" });
const toast = (page: Page) => page.locator(".toast:not([data-leaving])");
/** Waits for the toast and rests the pointer on it, so it stays until its button is pressed. */
const holdToast = async (page: Page, text: string) => {
  await expect(toast(page)).toContainText(text);
  await toast(page).hover();
};
const popover = (page: Page) => page.locator(".change-pop:popover-open");
/** What opens a change: a mark on the resume, or a chip under the bar. */
const marks = (page: Page) => page.locator("button[data-mark]");

const profile = async () => (await claude("profile get")).profile;

/** What an application is and how it prints, but for when it was last written and what waits. */
const application = async (id: string) => {
  const read = await claude("application get", { id, resume: true });
  const { updatedAt: _, pendingChanges: __, ...rest } = read;
  expect(rest.resume, "the resume as it prints").toHaveProperty("basics");
  // What is left out is a set, listed in the order it was left out.
  const tailoring = rest.tailoring as { excluded: string[] };
  return { ...rest, tailoring: { ...tailoring, excluded: tailoring.excluded.toSorted() } };
};

/** From here on the page hears nothing of what is written elsewhere. */
const missUpdates = async (page: Page) => {
  const body = await (await page.waitForResponse("**/presence")).text();
  await page.route("**/presence", (route) =>
    route.fulfill({ body, contentType: "application/json" })
  );
};

const openProfile = async (page: Page) => {
  await page.goto("/profile");
  await expect(page.getByRole("navigation", { name: "Profile sections" })).toBeVisible();
};

const openApplication = async (page: Page, id: string) => {
  await page.goto(`/applications/${id}`);
  await expect(page.locator(".sheet canvas").first()).toBeVisible();
};

const keepAll = async (page: Page) => {
  await bar(page).getByRole("button", { name: "Keep all" }).click();
  await expect(bar(page)).toHaveCount(0);
};

/** An application with nothing to review. */
const newApplication = async (page: Page, company: string) => {
  const made = await claude("application create", { company, role: "Engineer" });
  const { id } = made as { id: string };
  await openApplication(page, id);
  await keepAll(page);
  return id;
};

/** Opens each change that is left and undoes it, going to its section first on the profile. */
const undoOneByOne = async (page: Page) => {
  for (let left = 40; (await bar(page).count()) > 0; left--) {
    expect(left, "every change goes once it is undone").toBeGreaterThan(0);
    if ((await marks(page).count()) === 0) {
      await page
        .locator(".sidenav__link", { has: page.locator(".sidenav__changed") })
        .first()
        .click();
    }
    const keys = () => marks(page).evaluateAll((all) => all.map((mark) => mark.dataset.mark));
    const [first] = await keys();
    await marks(page).first().click();
    await expect(popover(page)).toBeVisible();
    // The popover stays until each change in it has its answer.
    const undos = popover(page).getByRole("button", { name: "Undo", exact: true });
    const changes = popover(page).getByRole("listitem");
    for (let here = await changes.count(); here > 0; here--) {
      await undos.first().click();
      await expect(changes).toHaveCount(here - 1);
    }
    await expect.poll(keys).not.toContain(first);
  }
};

type Ids = Awaited<ReturnType<typeof profileIds>>;
/** The ids of the list lines of a school and a project. */
const listIds = ({ profile }: Ids) => {
  const [, school] = profile.education;
  const [project] = profile.projects;
  return [`${school?.id}:courses`, `${project?.id}:roles`, `${project?.id}:keywords`];
};

/** Gives them courses, roles and keywords, which the seeded profile has none of. */
const addLists = ({ profile }: Ids) => ({
  change: [
    { id: profile.education[1]?.id, fields: { courses: ["Algorithms", "Databases"] } },
    { id: profile.projects[0]?.id, fields: { roles: ["Maintainer"], keywords: ["React"] } },
  ],
});

type Write = {
  /** The write is about an entry's lists, so the profile gets some. */
  lists?: boolean;
  /** What it takes to get there, kept before the write under test. */
  first?: (ids: Ids) => Record<string, unknown>;
  input: (ids: Ids) => Record<string, unknown>;
  /** What the bar says the agent did, with its chips. */
  says: string | RegExp | string[];
  /** What the profile has afterwards. */
  gives?: Record<string, unknown>;
};

const barSays = async (page: Page, says: Write["says"]) => {
  for (const words of [says].flat()) await expect(bar(page)).toContainText(words);
};

const lead = ({ work, bullet }: Ids) => bullet(work("Cartwheel"), "Lead the web platform");

const PROFILE_WRITES: Record<string, Write> = {
  "replaces the whole profile": {
    // Without its one entry, the sidebar no longer lists the section.
    first: () => ({ add: [{ section: "references", entry: { name: "Sam", reference: "Hire." } }] }),
    input: () => ({
      replace: {
        basics: { name: "Maya F.", summary: "Short." },
        work: [{ name: "Cartwheel", position: "Principal engineer", highlights: ["One line."] }],
        skills: [{ name: "Languages", keywords: ["TypeScript"] }],
      },
    }),
    says: /changed \d+ sections/,
  },
  "changes the basics": {
    input: () => ({
      basics: {
        name: "Maya F.",
        label: "Principal engineer",
        email: "maya@example.org",
        phone: "+351 900 000 000",
        url: "https://maya.example.org",
        summary: "Short.",
        image: "https://maya.example.org/me.jpg",
        location: {
          address: "Rua das Flores 1",
          postalCode: "4050-262",
          city: "Porto",
          region: "Norte",
          countryCode: "ES",
        },
        profiles: [{ network: "GitLab", username: "maya", url: "https://gitlab.com/maya" }],
      },
    }),
    says: "changed the basics and the summary",
  },
  "changes a link without an address": {
    first: () => ({ basics: { profiles: [{ network: "Skype", username: "maya.f" }] } }),
    input: () => ({ basics: { profiles: [{ network: "Skype", username: "maya" }] } }),
    says: "changed the basics",
  },
  "adds an entry and a line": {
    input: ({ work }) => ({
      add: [
        { section: "awards", entry: { title: "Engineer of the year", date: "2024" } },
        { entryId: work("Cartwheel").id, bullet: "Ran the hiring panel." },
      ],
    }),
    says: "changed experience and awards",
  },
  "changes an entry and a line": {
    input: (ids) => ({
      change: [
        {
          id: ids.work("Cartwheel").id,
          fields: { position: "Principal engineer", endDate: "2025" },
        },
        { id: lead(ids), fields: { text: "Lead the platform team." } },
      ],
    }),
    says: "changed experience",
  },
  "removes an entry and a line": {
    input: (ids) => ({ remove: [ids.work("Fernway Travel").id, lead(ids)] }),
    says: "changed experience",
  },
  "changes the section order": {
    input: () => ({ sectionOrder: ["skills", "projects", "work"] }),
    says: "Changed the section order",
  },
};

const { basics: _, location: __, link: ___, ...SECTIONS } = PROFILE_FIELDS;

/** A value for each field a section's entries have, a different one for each `version`. */
const entryWith = (section: keyof typeof SECTIONS, version: 1 | 2) =>
  Object.fromEntries(
    Object.entries(SECTIONS[section]).map(([field, kind]) => {
      if (kind === "url") return [field, `https://${section}.example.org/${version}`];
      if (/date$/i.test(field)) return [field, `202${version}-0${version}`];
      const text = `The ${field}, version ${version}`;
      return [field, kind === "text" ? text : [text]];
    })
  );

// Every field an entry can have, from the table of commands, so a new one is covered by being there.
for (const section of Object.keys(SECTIONS) as (keyof typeof SECTIONS)[]) {
  const { highlights, ...fields } = entryWith(section, 2);
  PROFILE_WRITES[`changes every field in ${section}`] = {
    first: () => ({ add: [{ section, entry: entryWith(section, 1) }] }),
    input: ({ profile }) => {
      const entry = profile[section]?.at(-1);
      const line = entry?.highlights?.[0];
      return {
        change: [
          { id: entry?.id, fields },
          ...(line ? [{ id: line.id, fields: { text: highlights?.[0] } }] : []),
        ],
      };
    },
    says: /changed \w+/,
    // The command took every one of them.
    gives: { [section]: expect.arrayContaining([expect.objectContaining(fields)]) },
  };
}

const TAILOR_WRITES: Record<string, Write> = {
  "leaves things out": {
    input: (ids) => ({
      exclude: [lead(ids), ids.work("Pixelmint Studio").id, "contact:phone", "basics:summary"],
    }),
    says: "left out 4",
  },
  "puts things back": {
    first: (ids) => ({ exclude: [lead(ids), ids.work("Pixelmint Studio").id, "contact:phone"] }),
    input: (ids) => ({
      include: [lead(ids), ids.work("Pixelmint Studio").id, "contact:phone"],
    }),
    says: "put back 3",
  },
  "rewords lines": {
    input: (ids) => ({
      reword: [
        { itemId: lead(ids), field: "text", text: "Lead the six-person platform team." },
        { itemId: "basics", field: "summary", text: "Frontend engineer who ships." },
      ],
    }),
    says: "changed the summary and reworded 1 bullet",
  },
  "leaves out each list of an entry": {
    lists: true,
    input: (ids) => ({ exclude: listIds(ids) }),
    says: "left out 3",
  },
  "rewords each list of an entry": {
    lists: true,
    input: (ids) => ({
      reword: listIds(ids).map((itemId, at) => ({
        itemId,
        field: "text",
        text: ["Algorithms", "Author", "TypeScript, React"][at],
      })),
    }),
    says: "reworded 3 bullets",
  },
  "changes how it prints": {
    input: () => ({
      sectionOrder: ["skills", "work"],
      template: "minimal",
      pageTarget: 1,
      autoFit: false,
    }),
    says: [
      "Turned tightening off",
      "Changed the section order",
      "Template: Minimal, was Modern",
      "Page target: 1 page",
    ],
  },
};

const UPDATE_WRITES: Record<string, Write> = {
  "moves the status": {
    input: () => ({ status: "applied", appliedAt: "2026-11-02" }),
    says: "Moved it to Applied",
  },
  "closes it": {
    input: () => ({ status: "closed", outcome: "rejected", closedAt: "2026-11-20" }),
    says: "Moved it to Closed, rejected",
  },
  "marks an offer": {
    first: () => ({ status: "interviewing" }),
    input: () => ({ offer: true }),
    says: "Marked an offer",
  },
  "archives it": { input: () => ({ archived: true }), says: "Archived it" },
  "changes the job": {
    input: () => ({
      company: "Renamed",
      role: "Staff engineer",
      postingUrl: "https://jobs.example.com/1",
      jobDescription: "Build things.",
      notes: "Ask about the team.",
    }),
    says: [
      "Changed the company",
      "Changed the role",
      "Added the posting link",
      "Added the job description",
      "Added the notes",
    ],
  },
};

const CREATE_INPUT = {
  company: "Tidewater",
  role: "Engineer",
  postingUrl: "https://jobs.example.com/2",
  jobDescription: "Build things.",
  pageTarget: 1,
  template: "minimal",
};

/** Every command that writes, with what it can change. The rest only read. */
const WRITES: Partial<Record<CommandName, (ids: Ids) => Record<string, unknown>[]>> = {
  "profile update": (ids) => Object.values(PROFILE_WRITES).map(({ input }) => input(ids)),
  "application create": () => [CREATE_INPUT],
  "application tailor": (ids) => Object.values(TAILOR_WRITES).map(({ input }) => input(ids)),
  "application update": (ids) => Object.values(UPDATE_WRITES).map(({ input }) => input(ids)),
};
const READS = [
  "profile get",
  "profile export",
  "application list",
  "application get",
  "application export",
];

test.beforeEach(async () => {
  await claude("profile update", { replace: PROFILE });
});

/** The fields an input sets, as the paths `fieldsOf` gives. */
const fieldsSet = (value: unknown, path = ""): string[] => {
  if (Array.isArray(value)) return value.flatMap((part) => fieldsSet(part, path));
  if (typeof value !== "object" || value === null) return [path];
  return Object.entries(value).flatMap(([name, part]) =>
    fieldsSet(part, path ? `${path}.${name}` : name)
  );
};

/** A new command, or a new field of one, fails here until it is in the tables above. */
test("every command that writes, and every field it takes, is checked here", async () => {
  expect(COMMAND_NAMES.filter(isServerCommand).sort()).toEqual(
    [...Object.keys(WRITES), ...READS].sort()
  );
  const ids = await profileIds(agent);
  for (const [command, inputs] of Object.entries(WRITES)) {
    const set = inputs(ids).flatMap((input) => fieldsSet(input));
    const missed = fieldsOf(command as CommandName).filter(
      (field) => !set.some((path) => path === field || path.startsWith(`${field}.`))
    );
    expect(missed, command).toEqual([]);
  }
});

/** Undoing works the same in both themes, so each width takes one. */
const oncePerWidth = () =>
  test.skip(
    ({ colorScheme, isMobile }) => (colorScheme === "dark") !== isMobile,
    "Checked in the other theme"
  );

test.describe("undoing what profile update did", () => {
  oncePerWidth();
  for (const [what, { first, input, says, gives = {} }] of Object.entries(PROFILE_WRITES)) {
    test(what, async ({ page }) => {
      if (first) await claude("profile update", first(await profileIds(agent)));
      const ids = await profileIds(agent);
      await openProfile(page);
      if ((await bar(page).count()) > 0) await keepAll(page);
      const before = await profile();
      await claude("profile update", input(ids));
      const after = await profile();
      expect(after).not.toEqual(before);
      expect(after).toMatchObject(gives);

      await openProfile(page);
      await expect(bar(page)).toContainText(AGENT);
      await barSays(page, says);
      await bar(page).getByRole("button", { name: "Undo all" }).click();
      await holdToast(page, "Undid Claude Code’s changes");
      expect(await profile()).toEqual(before);
      await toast(page).getByRole("button", { name: "Redo" }).click();
      await expect(bar(page)).toBeVisible();
      expect(await profile()).toEqual(after);

      await undoOneByOne(page);
      await expect.poll(profile).toEqual(before);
    });
  }
});

for (const [command, writes] of [
  ["application tailor", TAILOR_WRITES],
  ["application update", UPDATE_WRITES],
] as const) {
  test.describe(`undoing what ${command} did`, () => {
    oncePerWidth();
    for (const [what, { lists, first, input, says }] of Object.entries<Write>(writes)) {
      test(what, async ({ page }) => {
        if (lists) await claude("profile update", addLists(await profileIds(agent)));
        const id = await newApplication(page, "Tidewater");
        const ids = await profileIds(agent);
        if (first) {
          await claude(command, { id, ...first(ids) });
          await openApplication(page, id);
          await keepAll(page);
        }
        const before = await application(id);
        await claude(command, { id, ...input(ids) });
        const after = await application(id);
        expect(after).not.toEqual(before);

        await openApplication(page, id);
        await barSays(page, says);
        await bar(page).getByRole("button", { name: "Undo all" }).click();
        await holdToast(page, "Undid Claude Code’s changes");
        expect(await application(id)).toEqual(before);
        await toast(page).getByRole("button", { name: "Redo" }).click();
        await expect(bar(page)).toBeVisible();
        expect(await application(id)).toEqual(after);

        await undoOneByOne(page);
        await expect.poll(() => application(id)).toEqual(before);
      });
    }
  });
}

test("undoing what application create did", async ({ page }) => {
  const made = await claude("application create", CREATE_INPUT);
  const { id } = made as { id: string };
  await openApplication(page, id);
  await expect(bar(page)).toContainText("Added this application");
  const before = await application(id);
  await bar(page).getByRole("button", { name: "Undo all" }).click();
  await expect(page).toHaveURL(/\/$/);
  await holdToast(page, "Undid Claude Code’s changes");
  await expect(claude("application get", { id })).rejects.toThrow("not found");

  await toast(page).getByRole("button", { name: "Redo" }).click();
  await expect(page).toHaveURL(new RegExp(id));
  await expect(bar(page)).toContainText("Added this application");
  expect(await application(id)).toEqual(before);
});

test("keeps only what the page showed, and Keep can be undone", async ({ page }) => {
  const id = await newApplication(page, "Tidewater");
  await claude("application update", { id, notes: "One" });
  await openApplication(page, id);
  await missUpdates(page);
  await claude("application update", { id, status: "applied" });

  await bar(page).getByRole("button", { name: "Keep all" }).click();
  await holdToast(page, "Kept Claude Code’s changes");
  // The page now shows the change made after it loaded.
  await expect(bar(page)).toContainText("Moved it to Applied");
  await expect(bar(page)).not.toContainText("notes");
  await toast(page).getByRole("button", { name: "Undo" }).click();
  await expect(bar(page)).toContainText("Added the notes");
});

test("the board says an application waits only while its page has something to review", async ({
  page,
}, info) => {
  const company = `Waiting ${info.project.name}`;
  const id = await newApplication(page, company);
  const card = page.locator(".board-card", { hasText: company });
  const waiting = card.locator(".board-card__agent");
  await page.goto("/");
  await expect(card).toBeVisible();
  await expect(waiting).toHaveCount(0);

  await claude("application update", { id, notes: "Ask about the team." });
  await runCommand("Codex", "application tailor", { id, pageTarget: 2 });
  await page.goto("/");
  await expect(waiting).toContainText("Changes from 2 agents");
  await openApplication(page, id);
  await expect(bar(page)).toContainText(/^Claude Code and Codex\s+· /);
  await expect(marks(page)).toHaveText(["Added the notes", "Page target: 2 pages"]);

  // Writing over one of them answers it, and undoing the other leaves nothing.
  await page.getByRole("textbox", { name: "Notes" }).fill("Mine");
  await expect(bar(page)).toContainText(/^Codex\s+· /);
  await undoOneByOne(page);
  await expect(page.getByRole("textbox", { name: "Notes" })).toHaveValue("Mine");
  await page.goto("/");
  await expect(card).toBeVisible();
  await expect(waiting).toHaveCount(0);
});

test("undoing a profile change keeps what the person edited since", async ({ page }) => {
  await openProfile(page);
  if ((await bar(page).count()) > 0) await keepAll(page);
  await claude("profile update", { basics: { label: "Agent headline", phone: "555 0100" } });
  await openProfile(page);
  await page.getByLabel("City").fill("Porto");
  await page.getByLabel("Headline").fill("My headline");
  // Writing over the agent's headline answers that change; the phone still waits.
  await expect(marks(page)).toHaveText(["Changed the phone"]);

  await bar(page).getByRole("button", { name: "Undo all" }).click();
  await expect(toast(page)).toContainText("Your own change to the headline stays.");
  await expect(page.getByLabel("Headline")).toHaveValue("My headline");
  await expect(page.getByLabel("City")).toHaveValue("Porto");
  await expect(page.getByLabel("Phone")).toHaveValue(PROFILE.basics.phone);
});

test("the popover stays where it is while an answer draws the page again", async ({ page }) => {
  const id = await newApplication(page, "Tidewater");
  const { work, bullet } = await profileIds(agent);
  await claude("application tailor", {
    id,
    exclude: ["Mentored", "Partnered"].map((start) => bullet(work("Cartwheel"), start)),
  });
  await openApplication(page, id);
  const both = await marks(page).getAttribute("data-mark");
  await marks(page).click();
  const undo = popover(page).getByRole("button", { name: "Undo", exact: true });
  await expect(undo).toHaveCount(2);
  // Where it is put, which leaves out the movement of its opening.
  await page.evaluate(() => {
    const popover = document.querySelector(".change-pop") as HTMLElement;
    const tops = new Set<string>();
    const look = () => {
      tops.add(popover.style.top);
      requestAnimationFrame(look);
    };
    look();
    Object.assign(window, { popoverTops: () => [...tops] });
  });
  await undo.first().click();
  await expect(undo).toHaveCount(1);
  await expect(marks(page)).not.toHaveAttribute("data-mark", both as string);
  await expect(page.locator(".sheet canvas").first()).toBeVisible();
  const tops = () =>
    page.evaluate(() => (window as unknown as { popoverTops: () => string[] }).popoverTops());
  expect(await tops()).toHaveLength(1);
  await undo.click();
  await expect(bar(page)).toHaveCount(0);
});

test("marks at one spot share a tab, and every mark is in reach", async ({ page }) => {
  const id = await newApplication(page, "Tidewater");
  const ids = await profileIds(agent);
  const { work, bullet } = ids;
  await claude("application tailor", {
    id,
    exclude: [
      bullet(work("Cartwheel"), "Mentored"),
      bullet(work("Cartwheel"), "Partnered"),
      bullet(work("Pixelmint Studio"), "Taught clients"),
    ],
    reword: [
      { itemId: lead(ids), field: "text", text: "Lead the six-person platform team." },
      {
        itemId: bullet(work("Cartwheel"), "Cut the checkout"),
        field: "text",
        text: "Cut the checkout bundle by 38%.",
      },
      {
        itemId: bullet(work("Fernway Travel"), "Rebuilt the booking"),
        field: "text",
        text: "Rebuilt the booking flow.",
      },
    ],
    pageTarget: 3,
  });
  await openApplication(page, id);
  await expect(bar(page)).toContainText("Claude Code reworded 3 bullets and left out 3");
  await expect(bar(page).getByRole("button", { name: "Page target: 3 pages" })).toBeVisible();
  const count = await marks(page).count();
  // The cuts are apart or joined, never on top of one another.
  expect(count).toBeGreaterThanOrEqual(5);
  const titles = new Set<string>();
  for (let at = 0; at < count; at++) {
    const mark = marks(page).nth(at);
    // By pointer: the middle of the mark is the mark, with nothing over it, inside the window.
    await mark.scrollIntoViewIfNeeded();
    const hit = await mark.evaluate((element) => {
      const box = element.getBoundingClientRect();
      const [x, y] = [box.left + box.width / 2, box.top + box.height / 2];
      return (
        box.left >= 0 &&
        box.right <= document.documentElement.clientWidth &&
        element.contains(document.elementFromPoint(x, y))
      );
    });
    expect(hit, await mark.getAttribute("aria-label").then(String)).toBe(true);
    await mark.click();
    await expect(popover(page)).toBeVisible();
    for (const text of await popover(page).locator(".change-pop__was").allInnerTexts()) {
      titles.add(text);
    }
    await page.keyboard.press("Escape");
    await expect(popover(page)).toHaveCount(0);

    // By keyboard: Enter opens it, Tab reaches its buttons, and Escape comes back to it.
    await expect(mark).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(popover(page)).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(popover(page).getByRole("button").first()).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(mark).toBeFocused();
  }
  // Three rewordings, three lines left out, and the page target.
  expect(titles.size).toBe(7);
  // The two neighbours left out of Cartwheel share a tab.
  await expect(page.locator(".mark-cut")).toHaveCount(2);
  await expect(page.locator(".mark-cut", { hasText: "2" })).toHaveCount(1);
});

test("an entry's changes take little room, and one answer", async ({ page }, info) => {
  await openProfile(page);
  if ((await bar(page).count()) > 0) await keepAll(page);
  const ids = await profileIds(agent);
  const { id, highlights = [] } = ids.work("Cartwheel");
  await claude("profile update", {
    change: [
      { id, fields: { position: "Staff engineer", location: "Porto" } },
      ...highlights.map((line) => ({ id: line.id, fields: { text: `${line.text} More.` } })),
    ],
  });
  await openSection(page, "work");
  await marks(page).click();
  const height = page.viewportSize()?.height ?? 0;
  const box = async () => (await popover(page).boundingBox()) ?? { height };
  await expect.poll(async () => (await box()).height).toBeGreaterThan(200);
  expect((await box()).height).toBeLessThan(height * 0.62);
  await expect(marks(page)).toBeInViewport({ ratio: 1 });

  const close = popover(page).getByRole("button", { name: "Close" });
  if (info.project.use.isMobile) {
    await close.click();
    await expect(popover(page)).toHaveCount(0);
    await marks(page).click();
  } else await expect(close).toHaveCount(0);
  const count = highlights.length + 2;
  await popover(page)
    .getByRole("button", { name: `Keep all ${count}` })
    .click();
  await expect(bar(page)).toHaveCount(0);
  await holdToast(page, "Kept Claude Code’s changes");
  await toast(page).getByRole("button", { name: "Undo" }).click();
  await marks(page).click();
  await popover(page)
    .getByRole("button", { name: `Undo all ${count}` })
    .click();
  await expect(bar(page)).toHaveCount(0);
  await expect
    .poll(profile)
    .toMatchObject({ work: [{ position: "Senior frontend engineer" }, {}, {}, {}] });
});

const openSection = async (page: Page, section: string) => {
  await page.goto(`/profile?sec=${section}`);
  await expect(page.locator("#pane-title")).toBeVisible();
};

test("writing in an agent's new entry keeps those words, and the rest still waits", async ({
  page,
}) => {
  await openProfile(page);
  if ((await bar(page).count()) > 0) await keepAll(page);
  await claude("profile update", {
    add: [
      {
        section: "projects",
        entry: {
          name: "Driftwood",
          url: "https://driftwood.example.org",
          highlights: ["Buitl the parser.", "Shipped it to 200 teams."],
        },
      },
    ],
  });
  await openSection(page, "projects");
  await expect(marks(page)).toHaveText(["Added Driftwood"]);
  await page
    .getByRole("button", { name: /^Driftwood/, expanded: false })
    .last()
    .click();
  await page.getByLabel("Bullet 1", { exact: true }).fill("Built the parser.");

  await expect(marks(page)).toHaveText(["Driftwood3 changes"]);
  await expect(bar(page)).toContainText("Claude Code changed projects");
  await marks(page).click();
  const changes = popover(page).getByRole("listitem");
  await expect(changes).toContainText(["Added the name", "Added this bullet", "Added the link"]);
  // Enter held down opens it, and answers nothing.
  await page.keyboard.press("Escape");
  await expect(marks(page)).toBeFocused();
  for (let i = 0; i < 6; i++) await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(popover(page)).toBeFocused();
  await expect(changes).toHaveCount(3);

  // Undo one by keyboard: the rest stay open, on the next.
  const undos = changes.getByRole("button", { name: "Undo" });
  await undos.nth(1).press("Enter");
  await expect(changes).toContainText(["Added the name", "Added the link"]);
  // The buttons wait for the answer.
  await expect(toast(page)).toContainText("Undone");
  await expect(undos.nth(1)).toBeEnabled();
  await expect(undos.nth(1)).toBeFocused();
  // With one left, still on Undo.
  await page.keyboard.press("Enter");
  await expect(changes).toHaveCount(1);
  await expect(popover(page).getByRole("button", { name: "Undo" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(marks(page)).toBeFocused();

  await bar(page).getByRole("button", { name: "Undo all" }).click();
  await expect(toast(page)).toContainText("Your own change");
  await expect(page.getByLabel("Bullet 1", { exact: true })).toHaveValue("Built the parser.");
  const { projects } = (await profile()) as { projects: Record<string, unknown>[] };
  expect(projects).toContainEqual({
    id: expect.any(String),
    highlights: [expect.objectContaining({ text: "Built the parser." })],
  });
});

test("writing in an agent's new application keeps that, and the rest still waits", async ({
  page,
}) => {
  const made = await claude("application create", CREATE_INPUT);
  const { id } = made as { id: string };
  await openApplication(page, id);
  await page.getByRole("textbox", { name: "Notes" }).fill("Met them in May");
  const rest = [
    /^Added the posting link$/,
    /^Added the job description$/,
    /^Template: /,
    /^Page target: 1 page$/,
  ];
  await expect(marks(page)).toHaveText(rest);
  await openApplication(page, id);
  await expect(marks(page)).toHaveText(rest);
  await undoOneByOne(page);
  await expect(page.getByRole("textbox", { name: "Notes" })).toHaveValue("Met them in May");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Tidewater");
});

test("typing while an undo runs keeps both the typing and the undo", async ({ page }) => {
  await openProfile(page);
  if ((await bar(page).count()) > 0) await keepAll(page);
  await claude("profile update", { basics: { phone: "555 0100", label: "Agent headline" } });
  await openProfile(page);
  // The undo reaches the server, and its answer waits until something is typed.
  let answer = () => {};
  const typed = new Promise<void>((resolve) => {
    answer = resolve;
  });
  await page.route(/_server/, async (route) => {
    const response = await route.fetch();
    await typed;
    await route.fulfill({ response });
  });
  await bar(page).getByRole("button", { name: "Undo all" }).click();
  await page.getByLabel("City").fill("Porto");
  // Longer than an edit waits before it saves.
  await page.waitForTimeout(1200);
  answer();

  await expect(toast(page)).toContainText("Undid Claude Code’s changes");
  await expect(page.getByLabel("Phone")).toHaveValue(PROFILE.basics.phone);
  await expect(page.getByLabel("City")).toHaveValue("Porto");
  const { phone, label, location } = PROFILE.basics;
  await expect
    .poll(async () => (await profile()) as object)
    .toMatchObject({ basics: { phone, label, location: { ...location, city: "Porto" } } });
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(bar(page)).toHaveCount(0);
});

test("typing leaves what an agent changed meanwhile to review", async ({ page }) => {
  await openProfile(page);
  if ((await bar(page).count()) > 0) await keepAll(page);
  await openProfile(page);
  await claude("profile update", { basics: { phone: "555 0100" } });
  await page.getByLabel("Headline").fill("My headline");
  await expect(marks(page)).toHaveText(["Changed the phone"]);
  await expect(page.getByLabel("Phone")).toHaveValue("555 0100");
  const { basics } = PROFILE;
  await expect
    .poll(profile)
    .toMatchObject({ basics: { phone: "555 0100", label: "My headline", email: basics.email } });
});

test("typing leaves alone what another tab undid", async ({ page, context }) => {
  await openProfile(page);
  if ((await bar(page).count()) > 0) await keepAll(page);
  await claude("profile update", { basics: { phone: "555 0100" } });
  await openProfile(page);
  const other = await context.newPage();
  await openProfile(other);
  await bar(other).getByRole("button", { name: "Undo all" }).click();
  await expect(bar(other)).toHaveCount(0);

  await page.getByLabel("Headline").fill("My headline");
  await expect(page.getByLabel("Phone")).toHaveValue(PROFILE.basics.phone);
  await expect(bar(page)).toHaveCount(0);
  await expect
    .poll(profile)
    .toMatchObject({ basics: { phone: PROFILE.basics.phone, label: "My headline" } });
});

test("however many changes wait, what they are in stays in view", async ({ page }, info) => {
  const ids = await profileIds(agent);
  await openProfile(page);
  if ((await bar(page).count()) > 0) await keepAll(page);
  const lines = ids.profile.work.flatMap((entry) => entry.highlights ?? []);
  await claude("profile update", {
    change: [
      ...lines.map((line) => ({ id: line.id, fields: { text: `${line.text} More.` } })),
      ...ids.profile.work.map((entry) => ({ id: entry.id, fields: { location: "Lisbon" } })),
    ],
    add: Array.from({ length: 12 }, (_, at) => ({
      section: "work",
      entry: { name: `Company ${at}`, position: "Engineer" },
    })),
  });
  await openSection(page, "work");
  // One for each entry, whatever changed in it.
  await expect(marks(page)).toHaveCount(ids.profile.work.length + 12);
  await expect(page.locator("#pane-title")).toBeInViewport();
  await expect(page.locator(".entry-row").first()).toBeInViewport();
  const { height } = (await marks(page).first().boundingBox()) as { height: number };
  expect(height).toBeGreaterThanOrEqual(info.project.use.isMobile ? 44 : 24);
});

test("answering in a tab that is behind says it was reviewed already", async ({
  page,
  context,
}) => {
  const id = await newApplication(page, "Tidewater");
  await claude("application update", { id, notes: "One", role: "Staff engineer" });
  await openApplication(page, id);
  const behind = await context.newPage();
  await openApplication(behind, id);
  await missUpdates(behind);
  await bar(page).getByRole("button", { name: "Undo all" }).click();
  await expect(bar(page)).toHaveCount(0);
  await bar(behind).getByRole("button", { name: "Keep all" }).click();
  await expect(toast(behind)).toHaveText(/^Those were already reviewed/);
  await expect(bar(behind)).toHaveCount(0);
});

test("focus goes to the heading once nothing is left to review", async ({ page }) => {
  await openProfile(page);
  if ((await bar(page).count()) > 0) await keepAll(page);
  await claude("profile update", { basics: { phone: "555 0100" } });
  await openProfile(page);
  await marks(page).focus();
  await page.keyboard.press("Enter");
  await popover(page).getByRole("button", { name: "Undo" }).press("Enter");
  await expect(bar(page)).toHaveCount(0);
  await expect(page.locator("#pane-title")).toBeFocused();

  const id = await newApplication(page, "Tidewater");
  await claude("application update", { id, notes: "One" });
  await openApplication(page, id);
  await bar(page).getByRole("button", { name: "Keep all" }).press("Enter");
  await expect(bar(page)).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
});
