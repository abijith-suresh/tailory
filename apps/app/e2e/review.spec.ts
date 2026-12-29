import {
  COMMAND_NAMES,
  type CommandName,
  isServerCommand,
  PROFILE_FIELDS,
} from "../src/shared/commands";
import { fieldsOf, PROFILE, profileIds, runCommand } from "./agent";
import {
  bar,
  expectMarks,
  keepAll,
  marks,
  popover,
  review,
  reviewButton,
  toChanges,
  toForm,
  undoAll,
} from "./review";
import { expect, type Page, test } from "./test";

/**
 * Reviewing what agents changed. For every command that writes, each thing it can change is changed
 * by the real command, found on the page, and undone there: all at once, then one by one.
 */

const AGENT = "Claude Code";
const claude = (command: CommandName, input: Record<string, unknown> = {}) =>
  runCommand(AGENT, command, input);
const agent = { call: claude, close: async () => {} };

const toast = (page: Page) => page.locator(".toast:not([data-leaving])");
/** Waits for the toast and rests the pointer on it, so it stays until its button is pressed. */
const holdToast = async (page: Page, text: string) => {
  await expect(toast(page)).toContainText(text);
  await toast(page).hover();
};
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

/** The profile with nothing to review. */
const openKeptProfile = async (page: Page) => {
  await openProfile(page);
  if ((await bar(page).count()) > 0) await keepAll(page);
};

/** An application with nothing to review. */
const newApplication = async (page: Page, company: string) => {
  const made = await claude("application create", { company, role: "Engineer" });
  const { id } = made as { id: string };
  await openApplication(page, id);
  await keepAll(page);
  return id;
};

/**
 * Starts the review and undoes one change after the other, each found where it opens. A whole
 * answer goes on to the next, so nothing else has to be pressed.
 */
const undoOneByOne = async (page: Page) => {
  await review(page);
  const undo = popover(page).getByRole("button", { name: "Undo", exact: true }).first();
  for (let left = 90; (await bar(page).count()) > 0; left--) {
    expect(left, "every change goes once it is undone").toBeGreaterThan(0);
    await undo.click();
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
  /** What the bar says the agent did. */
  says: string | RegExp;
  /** What the profile has afterwards. */
  gives?: Record<string, unknown>;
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
    says: "changed the section order",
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
    says: /changed (education and projects|projects and education)/,
  },
  "rewords and leaves out the lists of skills": {
    input: ({ profile }) => {
      const [languages, frameworks] = profile.skills ?? [];
      return {
        reword: [{ itemId: `${languages?.id}:keywords`, field: "text", text: "TypeScript, CSS" }],
        exclude: [`${frameworks?.id}:keywords`],
      };
    },
    says: "changed skills and left out 1",
  },
  "changes how it prints": {
    input: () => ({
      sectionOrder: ["skills", "work"],
      template: "minimal",
      pageTarget: 1,
      autoFit: false,
    }),
    says: "turned tightening off and changed the section order, the template and the page target",
  },
};

const UPDATE_WRITES: Record<string, Write> = {
  "moves the status": {
    input: () => ({ status: "applied", appliedAt: "2026-11-02" }),
    says: "moved it to Applied",
  },
  "closes it": {
    input: () => ({ status: "closed", outcome: "rejected", closedAt: "2026-11-20" }),
    says: "moved it to Closed, rejected",
  },
  "marks an offer": {
    first: () => ({ status: "interviewing" }),
    input: () => ({ offer: true }),
    says: "marked an offer",
  },
  "sets the next step": {
    first: () => ({ nextStep: "Send the task" }),
    input: () => ({ nextStep: "Interview", nextStepAt: "2199-01-08" }),
    says: "changed the next step",
  },
  "closes it with a next step": {
    first: () => ({ status: "interviewing", nextStep: "Interview", nextStepAt: "2199-01-08" }),
    input: () => ({ status: "closed", outcome: "rejected" }),
    says: "moved it to Closed, rejected",
  },
  "archives it": { input: () => ({ archived: true }), says: "archived it" },
  "changes the job": {
    input: () => ({
      company: "Renamed",
      role: "Staff engineer",
      postingUrl: "https://jobs.example.com/1",
      jobDescription: "Build things.",
      notes: "Ask about the team.",
    }),
    says: "changed 5 details",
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
      await openKeptProfile(page);
      const before = await profile();
      await claude("profile update", input(ids));
      const after = await profile();
      expect(after).not.toEqual(before);
      expect(after).toMatchObject(gives);

      await openProfile(page);
      await expect(bar(page)).toContainText(AGENT);
      await expect(bar(page)).toContainText(says);
      await undoAll(page);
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
        await expect(bar(page)).toContainText(says);
        await undoAll(page);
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
  await expect(bar(page)).toContainText("added this application");
  await claude("application update", { id, notes: "Ask about the team." });
  await expect(bar(page)).toContainText("added this application and changed the notes");
  // Undo all takes back what was done to it, and leaves whether it stays at all as its own answer.
  await undoAll(page);
  await holdToast(page, "Undid 1 change");
  await expect(bar(page)).toContainText(/^Claude Code added this application/);
  await expect(bar(page).getByRole("button", { name: /^Undo/ })).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(id));
  const before = await application(id);

  await review(page);
  await expect(popover(page).getByRole("button", { name: /^Undo/ })).toHaveCount(0);
  await popover(page).getByRole("button", { name: "Delete application" }).click();
  await expect(page).toHaveURL(/\/$/);
  await holdToast(page, "Application deleted");
  await expect(claude("application get", { id })).rejects.toThrow("not found");

  await toast(page).getByRole("button", { name: "Undo" }).click();
  await expect(page).toHaveURL(new RegExp(id));
  await expect(bar(page)).toContainText("added this application");
  expect(await application(id)).toEqual(before);
});

test("an application isn't deleted with a change in it that the page didn't show", async ({
  page,
}) => {
  const { id } = (await claude("application create", CREATE_INPUT)) as { id: string };
  await openApplication(page, id);
  await missUpdates(page);
  await claude("application update", { id, notes: "Ask for Maria." });

  await review(page);
  const remove = popover(page).getByRole("button", { name: "Delete application" });
  await remove.click();
  await expect(toast(page)).toContainText("It changed again since you opened this page");
  // The page now shows it, to choose again.
  await expect(bar(page)).toContainText("added this application and changed the notes");
  await expect(page.getByRole("textbox", { name: "Notes" })).toHaveValue("Ask for Maria.");
  await expect(page).toHaveURL(new RegExp(id));

  const next = bar(page).getByRole("button", { name: "Next change" });
  await next.click();
  await expect(popover(page)).toContainText("Ask for Maria.");
  await next.click();
  await remove.click();
  await expect(toast(page)).toContainText("Application deleted");
  await expect(claude("application get", { id })).rejects.toThrow("not found");
});

test("keeps only what the page showed, and Keep can be undone", async ({ page }) => {
  const id = await newApplication(page, "Tidewater");
  await claude("application update", { id, notes: "One" });
  await openApplication(page, id);
  await missUpdates(page);
  await claude("application update", { id, status: "applied" });

  await bar(page).getByRole("button", { name: "Keep", exact: true }).click();
  await holdToast(page, "Kept Claude Code’s changes");
  // The page now shows the change made after it loaded.
  await expect(bar(page)).toContainText("moved it to Applied");
  await expect(bar(page)).not.toContainText("notes");
  await toast(page).getByRole("button", { name: "Undo" }).click();
  await expect(bar(page)).toContainText("moved it to Applied and changed the notes");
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
  await expect(bar(page)).toContainText(/^Claude Code and Codex /);
  await expect(marks(page)).toHaveCount(0);
  await review(page);
  await expect(popover(page).getByRole("listitem")).toContainText([
    "Added the notes",
    "Set the page target",
  ]);
  await page.keyboard.press("Escape");

  // Writing over one of them answers it, and undoing the other leaves nothing.
  await page.getByRole("textbox", { name: "Notes" }).fill("Mine");
  await expect(bar(page)).toContainText(/^Codex /);
  await undoOneByOne(page);
  await expect(page.getByRole("textbox", { name: "Notes" })).toHaveValue("Mine");
  await page.goto("/");
  await expect(card).toBeVisible();
  await expect(waiting).toHaveCount(0);
});

test("undoing a profile change keeps what the person edited since", async ({ page }) => {
  await openKeptProfile(page);
  await claude("profile update", { basics: { label: "Agent headline", phone: "555 0100" } });
  await openProfile(page);
  await page.getByLabel("City", { exact: true }).fill("Porto");
  await page.getByLabel("Headline", { exact: true }).fill("My headline");
  await expect.poll(profile).toMatchObject({ basics: { label: "My headline" } });
  // Writing over the agent's headline answers that change; the phone still waits.
  await expectMarks(page, ["Claude Code changed the phone"]);

  await undoAll(page);
  await expect(toast(page)).toContainText("Your own change to the headline stays.");
  await toForm(page);
  await expect(page.getByLabel("Headline", { exact: true })).toHaveValue("My headline");
  await expect(page.getByLabel("City", { exact: true })).toHaveValue("Porto");
  await expect(page.getByLabel("Phone", { exact: true })).toHaveValue(PROFILE.basics.phone);
});

/** Every place down the window the popover is put, which leaves out the movement of its opening. */
const watchTops = async (page: Page) => {
  await page.evaluate(() => {
    const popover = document.querySelector(".change-pop") as HTMLElement;
    const tops = new Set<string>();
    const look = () => {
      if (popover.matches(":popover-open")) tops.add(popover.style.top);
      requestAnimationFrame(look);
    };
    look();
    Object.assign(window, { popoverTops: () => [...tops] });
  });
  return () =>
    page.evaluate(() => (window as unknown as { popoverTops: () => string[] }).popoverTops());
};

test("the popover opens where its change will be, and doesn't travel with the page", async ({
  page,
}) => {
  const id = await newApplication(page, "Tidewater");
  const { work } = await profileIds(agent);
  await claude("application tailor", { id, exclude: [work("Pixelmint Studio").id] });
  await openApplication(page, id);
  await page.setViewportSize({ width: page.viewportSize()?.width ?? 0, height: 420 });
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  const tops = await watchTops(page);
  await bar(page).getByRole("button", { name: "Review" }).click();
  await expect(popover(page)).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(100);
  await expect(marks(page)).toBeInViewport({ ratio: 0.9 });
  // Until it has stopped. `waitForFunction` would take the promise itself for a yes.
  const stands = () =>
    page.evaluate(async () => {
      const { scrollY } = window;
      await new Promise((done) => setTimeout(done, 150));
      return window.scrollY === scrollY;
    });
  await expect.poll(stands).toBe(true);
  expect(await tops()).toHaveLength(1);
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
  const tops = await watchTops(page);
  await undo.first().click();
  await expect(undo).toHaveCount(1);
  await expect(marks(page)).not.toHaveAttribute("data-mark", both as string);
  await expect(page.locator(".sheet canvas").first()).toBeVisible();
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
  await expect(bar(page)).toContainText(
    "Claude Code changed the page target, reworded 3 bullets and left out 3"
  );
  await expect(
    bar(page).getByRole("button", { name: "See 1 change not on the page" })
  ).toBeVisible();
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
    for (const text of await popover(page)
      .locator(".change-pop__was", { hasNotText: /^Now/ })
      .allInnerTexts()) {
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

test("an entry's own fields are one step, and each of its bullets another", async ({
  page,
}, info) => {
  await openKeptProfile(page);
  const ids = await profileIds(agent);
  const { id, highlights = [] } = ids.work("Cartwheel");
  await claude("profile update", {
    change: [
      { id, fields: { position: "Staff engineer", location: "Porto" } },
      ...highlights.map((line) => ({ id: line.id, fields: { text: `${line.text} More.` } })),
    ],
  });
  await openProfile(page);
  await review(page);
  const count = bar(page).locator(".stage-bar__count");
  await expect(count).toHaveText(`1 of ${highlights.length + 1}`);
  await expect(popover(page).getByRole("listitem")).toHaveCount(2);
  const height = page.viewportSize()?.height ?? 0;
  expect((await popover(page).boundingBox())?.height).toBeLessThan(height * 0.62);

  const close = popover(page).getByRole("button", { name: "Close" });
  if (info.project.use.isMobile) {
    await close.click();
    await expect(popover(page)).toHaveCount(0);
    await marks(page).first().click();
  } else await expect(close).toHaveCount(0);

  await popover(page).getByRole("button", { name: "Keep all 2" }).click();
  await expect(count).toHaveText(`1 of ${highlights.length}`);
  await expect(popover(page)).toContainText("reworded this bullet");
  await holdToast(page, "Kept 2 changes");
  await toast(page).getByRole("button", { name: "Undo" }).click();
  await expect(count).toHaveText(new RegExp(`of ${highlights.length + 1}$`));
  await undoOneByOne(page);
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
}, info) => {
  await openKeptProfile(page);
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
  await expectMarks(page, ["Claude Code added Driftwood"]);
  await page
    .getByRole("button", { name: /^Driftwood/, expanded: false })
    .last()
    .click();
  await page.getByLabel("Bullet 1", { exact: true }).fill("Built the parser.");

  await expectMarks(page, [/^3 changes: /]);
  await expect(bar(page)).toContainText("Claude Code changed projects");
  await review(page);
  const changes = popover(page).getByRole("listitem");
  await expect(changes).toContainText(["Added the name", "Added this bullet", "Added the link"]);
  // Escape goes back to what opened it. Enter held down opens it, and answers nothing.
  await page.keyboard.press("Escape");
  const opener = bar(page).getByRole("button", { name: "Review", exact: true });
  // A phone's pages opened with it, so there it goes to them.
  if (!info.project.use.isMobile) await expect(opener).toBeFocused();
  await marks(page).focus();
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

  await undoAll(page);
  await expect(toast(page)).toContainText("Your own change");
  await toForm(page);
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
  await expect(bar(page)).not.toContainText("added this application");
  await openApplication(page, id);
  await review(page);
  await expect(popover(page).getByRole("listitem")).toContainText([
    "Added the posting link",
    "Added the job description",
    "Changed the template",
    "Set the page target",
  ]);
  await undoOneByOne(page);
  await expect(page.getByRole("textbox", { name: "Notes" })).toHaveValue("Met them in May");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Tidewater");
});

test("typing while an undo runs keeps both the typing and the undo", async ({ page }) => {
  await openKeptProfile(page);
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
  await undoAll(page);
  await toForm(page);
  await page.getByLabel("City", { exact: true }).fill("Porto");
  // Longer than an edit waits before it saves.
  await page.waitForTimeout(1200);
  answer();

  await expect(toast(page)).toContainText("Undid Claude Code’s changes");
  await expect(page.getByLabel("Phone", { exact: true })).toHaveValue(PROFILE.basics.phone);
  await expect(page.getByLabel("City", { exact: true })).toHaveValue("Porto");
  const { phone, label, location } = PROFILE.basics;
  await expect
    .poll(async () => (await profile()) as object)
    .toMatchObject({ basics: { phone, label, location: { ...location, city: "Porto" } } });
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(bar(page)).toHaveCount(0);
});

test("typing leaves what an agent changed meanwhile to review", async ({ page }) => {
  await openKeptProfile(page);
  await openProfile(page);
  await claude("profile update", { basics: { phone: "555 0100" } });
  await page.getByLabel("Headline", { exact: true }).fill("My headline");
  await expect.poll(profile).toMatchObject({ basics: { label: "My headline" } });
  await expectMarks(page, ["Claude Code changed the phone"]);
  await expect(page.getByLabel("Phone", { exact: true })).toHaveValue("555 0100");
  const { basics } = PROFILE;
  await expect
    .poll(profile)
    .toMatchObject({ basics: { phone: "555 0100", label: "My headline", email: basics.email } });
});

test("typing leaves alone what another tab undid", async ({ page, context }) => {
  await openKeptProfile(page);
  await claude("profile update", { basics: { phone: "555 0100" } });
  await openProfile(page);
  const other = await context.newPage();
  await openProfile(other);
  await undoAll(other);
  await expect(bar(other)).toHaveCount(0);

  await page.getByLabel("Headline", { exact: true }).fill("My headline");
  await expect(page.getByLabel("Phone", { exact: true })).toHaveValue(PROFILE.basics.phone);
  await expect(bar(page)).toHaveCount(0);
  await expect
    .poll(profile)
    .toMatchObject({ basics: { phone: PROFILE.basics.phone, label: "My headline" } });
});

test("however many changes wait, what they are in stays in view", async ({ page }, info) => {
  const ids = await profileIds(agent);
  await openKeptProfile(page);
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
  await expect(page.locator("#pane-title")).toBeInViewport();
  await expect(page.locator(".entry-row").first()).toBeInViewport();
  await review(page);
  // Each entry's place and each bullet, and the new entries one by one.
  const steps = lines.length + ids.profile.work.length + 12;
  await expect(bar(page).locator(".stage-bar__count")).toHaveText(`1 of ${steps}`);
  const { height } = (await bar(page).boundingBox()) as { height: number };
  // One line, or two of 44 px on a phone.
  expect(height).toBeLessThan(info.project.use.isMobile ? 120 : 60);
  await bar(page).getByRole("button", { name: "Previous change" }).click();
  await expect(bar(page).locator(".stage-bar__count")).toHaveText(`${steps} of ${steps}`);
  await expect(bar(page)).toBeInViewport({ ratio: 1 });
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
  await undoAll(page);
  await expect(bar(page)).toHaveCount(0);
  await bar(behind).getByRole("button", { name: "Keep all" }).click();
  await expect(toast(behind)).toHaveText(/^Those were already reviewed/);
  await expect(bar(behind)).toHaveCount(0);
});

test("focus goes to the heading once nothing is left to review", async ({ page }, info) => {
  await openKeptProfile(page);
  await claude("profile update", { basics: { phone: "555 0100" } });
  await openProfile(page);
  await review(page);
  await popover(page).getByRole("button", { name: "Undo" }).press("Enter");
  await expect(bar(page)).toHaveCount(0);
  // On a phone the pages still lie over the form.
  await expect(
    info.project.use.isMobile
      ? page.getByRole("button", { name: "Close preview" })
      : page.locator("#pane-title")
  ).toBeFocused();

  const id = await newApplication(page, "Tidewater");
  await claude("application update", { id, notes: "One" });
  await openApplication(page, id);
  await bar(page).getByRole("button", { name: "Keep", exact: true }).press("Enter");
  await expect(bar(page)).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
});

test("a review by keyboard goes down every page and to what isn't on them, and says where it is", async ({
  page,
}, info) => {
  test.skip(Boolean(info.project.use.isMobile), "A phone has no arrow keys");
  await openKeptProfile(page);
  const { work, bullet } = await profileIds(agent);
  const northbeam = work("Northbeam Labs");
  await claude("profile update", {
    basics: { label: "Staff engineer", image: "https://maya.example.org/me.jpg" },
    change: [{ id: bullet(northbeam, "Wrote end"), fields: { text: "Wrote 90 tests." } }],
    remove: [bullet(work("Cartwheel"), "Mentored")],
    add: [{ section: "awards", entry: { title: "Engineer of the year", date: "2024" } }],
  });
  await openProfile(page);
  const status = bar(page).getByRole("status");
  await expect(status).toHaveText("");
  await bar(page).getByRole("button", { name: "Review" }).press("Enter");

  const steps = [
    "changed the headline",
    "removed: Mentored",
    "reworded",
    "added Engineer of the year",
    "added the photo",
  ];
  const seen: number[] = [];
  for (const [at, what] of steps.entries()) {
    if (at > 0) await page.keyboard.press("ArrowDown");
    await expect(status).toContainText(`Change ${at + 1} of ${steps.length}: `);
    await expect(status).toContainText(what);
    await expect(popover(page)).toBeFocused();
    // Its mark is in view, under the bar, on whatever page it is.
    const mark = page.locator("button[data-mark][aria-expanded=true]");
    await expect(mark).toHaveCount(1);
    await expect(mark).toBeInViewport({ ratio: 0.9 });
    seen.push(
      await mark.evaluate((element) =>
        [...document.querySelectorAll(".sheet")].indexOf(element.closest(".sheet") as Element)
      )
    );
  }
  expect(new Set(seen)).toEqual(new Set([0, 1, -1]));
  await expect(popover(page)).toContainText("https://maya.example.org/me.jpg");
  // Round to the first, and back to the last.
  await page.keyboard.press("ArrowDown");
  await expect(status).toContainText("Change 1 of 5: ");
  await page.keyboard.press("ArrowUp");
  await expect(status).toContainText("Change 5 of 5: ");

  await page.keyboard.press("u");
  await expect(status).toContainText("Change 1 of 4: ");
  // Like the buttons, the keys wait for the answer before.
  await expect(popover(page).getByRole("button", { name: "Keep", exact: true })).toBeEnabled();
  await page.keyboard.press("k");
  await expect(status).toContainText("Change 1 of 3: ");
  await page.keyboard.press("Escape");
  await expect(popover(page)).toHaveCount(0);
  await expect(marks(page).first()).toBeFocused();
  // Closed, the keys are the page's again.
  await page.keyboard.press("k");
  await expect(marks(page)).toHaveCount(3);
  await expect.poll(profile).toMatchObject({ basics: { label: "Staff engineer" } });
  expect((await profile()) as object).not.toHaveProperty("basics.image");
});

test("K, U and the arrows are letters and keys to a field, with a change open or not", async ({
  page,
}, info) => {
  test.skip(Boolean(info.project.use.isMobile), "A phone has no arrow keys");
  const id = await newApplication(page, "Tidewater");
  const ids = await profileIds(agent);
  await claude("application tailor", {
    id,
    reword: [{ itemId: lead(ids), field: "text", text: "Lead the six-person platform team." }],
  });
  await openApplication(page, id);
  const notes = page.getByRole("textbox", { name: "Notes" });
  await notes.click();
  await page.keyboard.type("ku");
  await expect(notes).toHaveValue("ku");
  await review(page);
  await popover(page).getByRole("button", { name: "Edit" }).click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type(" ku");
  await page.keyboard.press("ArrowUp");
  await expect(popover(page).getByRole("textbox")).toHaveValue(
    "Lead the six-person platform team. ku"
  );
  await expect(bar(page)).toBeVisible();
});

test("the bar stays over the resume, in view, and beside the form", async ({ page }, info) => {
  await openKeptProfile(page);
  await openSection(page, "work");
  const title = page.locator("#pane-title");
  const before = await title.boundingBox();
  await claude("profile update", { basics: { label: "Staff engineer" } });
  await expect(bar(page)).toBeAttached();
  expect(await title.boundingBox()).toEqual(before);
  await toChanges(page);
  const sheets = page.locator(".sheet");
  await sheets.last().scrollIntoViewIfNeeded();
  await sheets.last().evaluate((sheet) => sheet.scrollIntoView({ block: "end" }));
  await expect(bar(page)).toBeInViewport({ ratio: 1 });
  const [own, sheet] = [await bar(page).boundingBox(), await sheets.last().boundingBox()];
  expect(Math.abs((own?.x ?? 0) - (sheet?.x ?? 99))).toBeLessThanOrEqual(1);
  expect(Math.abs((own?.width ?? 0) - (sheet?.width ?? 99))).toBeLessThanOrEqual(2);
  if (info.project.use.isMobile) await toForm(page);
});

test("a change that comes in moves nothing and takes no focus while one is open or being typed", async ({
  page,
}, info) => {
  test.skip(Boolean(info.project.use.isMobile), "A phone shows the form or the pages");
  await openKeptProfile(page);
  await claude("profile update", { basics: { label: "Staff engineer" } });
  await openProfile(page);
  const city = page.getByLabel("City", { exact: true });
  await city.click();
  await page.keyboard.type(" a");
  const places = async () => [
    await city.boundingBox(),
    await bar(page).boundingBox(),
    await page.locator(".sheet").first().boundingBox(),
  ];
  await expect(bar(page)).toBeVisible();
  await expect(marks(page)).toHaveCount(1);
  const before = await places();
  await claude("profile update", { basics: { phone: "555 0100" } });
  await page.keyboard.type("b");
  await expect(page.getByLabel("Phone", { exact: true })).toHaveValue("555 0100");
  await expect(city).toBeFocused();
  await expect(city).toHaveValue("Lisbon ab");
  expect(await places()).toEqual(before);

  // With a change open, it stays the one that is answered.
  await review(page);
  const { work } = await profileIds(agent);
  await claude("profile update", {
    change: [{ id: work("Cartwheel").id, fields: { location: "Porto" } }],
  });
  for (let times = 0; times < 2; times++) await page.waitForResponse("**/presence");
  await expect(popover(page).getByRole("listitem")).toHaveCount(2);
  await popover(page).getByRole("button", { name: "Keep all 2" }).click();
  await expectMarks(page, [/the location of/]);
});

test("a phone's button says what waits, and opens the first of it", async ({ page }, info) => {
  test.skip(!info.project.use.isMobile, "Beside the form there is no button");
  await openKeptProfile(page);
  await expect(page.getByRole("button", { name: /^Preview/ })).toBeVisible();
  await claude("profile update", { basics: { label: "Staff engineer" } });
  await expect(reviewButton(page)).toHaveText("Review 1 change");
  const { work } = await profileIds(agent);
  await claude("profile update", {
    change: [{ id: work("Cartwheel").id, fields: { location: "Porto" } }],
  });
  await expect(reviewButton(page)).toHaveText("Review 2 changes");
  await reviewButton(page).click();
  await expect(popover(page)).toContainText("changed the headline");
  await popover(page).getByRole("button", { name: "Keep" }).click();
  await expect(popover(page)).toContainText("added the location");
  const [answers, over] = [await popover(page).boundingBox(), await bar(page).boundingBox()];
  // It never covers the way to the next.
  expect(answers?.y ?? 0).toBeGreaterThanOrEqual((over?.y ?? 0) + (over?.height ?? 999));
  // The toast is over the pages, clear of what is open, so the last answer can be taken back.
  await toast(page).getByRole("button", { name: "Undo" }).click();
  await expect(bar(page).locator(".stage-bar__count")).toHaveText(/ of 2$/);
  await keepAll(page);
});

test("a fact the profile didn't have is pointed out, until it is kept", async ({ page }) => {
  await openKeptProfile(page);
  const id = await newApplication(page, "Tidewater");
  const { work, bullet } = await profileIds(agent);
  await claude("application tailor", {
    id,
    reword: [
      {
        itemId: bullet(work("Cartwheel"), "Cut the checkout"),
        field: "text",
        text: "Cut the checkout bundle by 38%, lifting completed checkouts by 6%.",
      },
      { itemId: lead(await profileIds(agent)), field: "text", text: "Lead a team of six." },
    ],
  });
  await openApplication(page, id);
  await expect(bar(page)).toContainText("1 new fact");
  await review(page);
  await expect(popover(page)).not.toContainText("New fact");
  await bar(page).getByRole("button", { name: "Next change" }).click();
  await expect(popover(page)).toContainText("New fact: 6%");
  await popover(page).getByRole("button", { name: "Keep" }).click();
  await expect(popover(page)).toContainText("reworded this");
  await expect(popover(page)).not.toContainText("New fact");
});
