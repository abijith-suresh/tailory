import { exportJsonResumeDocument, parseJsonResumeDocument } from "@tailory/core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { CommandName } from "../shared/commands";
import {
  type DataContext,
  eraseEverything,
  getApplication,
  getProfile,
  listChanges,
  undoChange,
} from "./data";
import { editApplication } from "./pages";
import { importProfile, saveProfile } from "./profile-page";
import { refused, startTestServer, type TestServer, works } from "./testing/server";
import { runTool } from "./tools";

// What an agent sends either happens or is refused. Driven through the command line against a
// running server, beside the person's own edits in the browser.

let server: TestServer;
let you: DataContext;

beforeAll(async () => {
  server = await startTestServer();
  you = { db: server.db, actor: { kind: "user" } };
});

afterAll(() => server.close());

const RESUME = {
  basics: {
    name: "Maya Fernandes",
    email: "maya@example.com",
    location: { city: "Lisbon", countryCode: "PT" },
    profiles: [{ url: "https://github.com/maya" }, { url: "https://maya.dev" }],
  },
  work: [
    {
      name: "Acme",
      position: "Engineer",
      startDate: "Mar 2022",
      endDate: "Present",
      highlights: ["Built it", "Ran it"],
    },
  ],
  skills: [{ name: "Languages", keywords: ["Go"] }],
  projects: [{ name: "Ledger", keywords: ["Go", "SQL"] }],
};

let app: string;
let work: { id: string; highlights: { id: string }[] };
let built: string;
let ran: string;
let link: string;
let tool: string;
let skill: string;

beforeEach(async () => {
  eraseEverything(you.db);
  await works("profile update", { replace: RESUME });
  const { profile } = await works("profile get");
  work = profile.work[0];
  [built, ran] = work.highlights.map((bullet) => bullet.id) as [string, string];
  link = profile.basics.profiles[0].id;
  tool = profile.projects[0].id;
  skill = profile.skills[0].id;
  app = (await works("application create", { company: "Lumen", role: "Lead" })).id;
});

/** Everything stored, to show a refused command changed none of it. */
const stored = async () => ({
  profile: getProfile(you),
  application: getApplication(you, app),
  changes: listChanges(you),
});

describe("input a command doesn't take", () => {
  const cases: [CommandName, string, () => Record<string, unknown>, string[]][] = [
    ["application create", "no role", () => ({ company: "A" }), ["--role is needed"]],
    [
      "application create",
      "a page target of none",
      () => ({ company: "A", role: "B", pageTarget: 0 }),
      ["--page-target", "1 or more"],
    ],
    [
      "application create",
      "a page target in words",
      () => ({ company: "A", role: "B", pageTarget: "two" }),
      ["--page-target", "whole number"],
    ],
    [
      "application create",
      "a template that isn't there",
      () => ({ company: "A", role: "B", template: "fancy" }),
      ["--template", "compact-ats"],
    ],
    [
      "application create",
      "a posting that isn't on the web",
      () => ({ company: "A", role: "B", postingUrl: "javascript:alert(1)" }),
      ["--posting-url", "web address"],
    ],
    [
      "application tailor",
      "an unknown field",
      () => ({ id: app, excludes: [ran] }),
      ['"excludes"', "exclude,"],
    ],
    [
      "application tailor",
      "an unknown field of a rewording",
      () => ({ id: app, reword: [{ itemId: ran, field: "text", text: "x", old: "y" }] }),
      ['"old"', "itemId"],
    ],
    [
      "application tailor",
      "the skills of a group reworded",
      () => ({ id: app, reword: [{ itemId: skill, field: "keywords", text: "SQL" }] }),
      ['"keywords"', "Rewordable fields: name. Others change only in the profile"],
    ],
    [
      "application tailor",
      "the keywords of a project reworded as a field",
      () => ({ id: app, reword: [{ itemId: tool, field: "keywords", text: "SQL" }] }),
      ['"keywords"', `:keywords" and field "text"`],
    ],
    [
      "application tailor",
      "a bullet reworded to nothing",
      () => ({ id: app, reword: [{ itemId: ran, field: "text", text: " " }] }),
      ["reworded to nothing", "in exclude"],
    ],
    [
      "application tailor",
      "the headline reworded to nothing",
      () => ({ id: app, reword: [{ itemId: "basics", field: "label", text: "" }] }),
      ["reworded to nothing", "Give it some text"],
    ],
    [
      "application update",
      "an outcome on an open application",
      () => ({ id: app, outcome: "rejected" }),
      ["outcome", "closed"],
    ],
    [
      "application update",
      "an offer on a draft",
      () => ({ id: app, offer: true }),
      ["offer", "interviewing"],
    ],
    ["application update", "an empty company", () => ({ id: app, company: " " }), ["--company"]],
    [
      "application update",
      "a date that isn't one",
      () => ({ id: app, appliedAt: "soon" }),
      ["--applied-at", "2026-11-26"],
    ],
    [
      "application update",
      "a date still to come",
      () => ({ id: app, status: "applied", appliedAt: "2999-01-01" }),
      ["The applied date, 1 Jan 2999, is in the future."],
    ],
    [
      "application update",
      "closing before applying",
      () => ({
        id: app,
        status: "closed",
        outcome: "rejected",
        appliedAt: "2026-03-02",
        closedAt: "2026-03-01",
      }),
      ["The closed date, 1 Mar 2026, is before the applied date, 2 Mar 2026."],
    ],
    [
      "application update",
      "an applied date while drafting",
      () => ({ id: app, appliedAt: "2026-03-02" }),
      ["no applied date while drafting"],
    ],
    [
      "application update",
      "a day for a next step there isn't",
      () => ({ id: app, nextStepAt: "2027-01-06" }),
      ["Say what the next step on 6 Jan 2027 is."],
    ],
    [
      "application update",
      "a next step's day that isn't one",
      () => ({ id: app, nextStep: "Interview", nextStepAt: "Tuesday" }),
      ["--next-step-at", "2026-11-26"],
    ],
    [
      "application update",
      "a next step while closing",
      () => ({ id: app, status: "closed", outcome: "rejected", nextStep: "Call" }),
      ["A closed application has no next step."],
    ],
    ["application list", "a status that isn't one", () => ({ status: ["open"] }), ["--status"]],
    ["profile update", "a JSON Resume outside replace", () => RESUME, ['"work"', "replace"]],
    [
      "profile update",
      "an unknown field in basics",
      () => ({ basics: { headline: "x" } }),
      ['"headline"', "label"],
    ],
    [
      "profile update",
      "an unknown field in a link",
      () => ({ basics: { profiles: [{ link: "https://a.example" }] } }),
      ['"link"', "url"],
    ],
    [
      "profile update",
      "null for a text",
      () => ({ basics: { name: null } }),
      ["basics.name", "must be text"],
    ],
    [
      "profile update",
      "an unknown field in a new entry",
      () => ({ add: [{ section: "work", entry: { name: "B", company: "B" } }] }),
      ['"company"', "position", "highlights"],
    ],
    [
      "profile update",
      "a new entry without its fields",
      () => ({ add: [{ section: "work" }] }),
      ["add[0]", "entry: is needed"],
    ],
    [
      "profile update",
      "a section that isn't one",
      () => ({ sectionOrder: ["jobs"] }),
      ["sectionOrder[0]", "must be one of summary, work"],
    ],
    [
      "profile update",
      "an object in place of a list",
      () => ({ remove: { id: ran } }),
      ["remove", "must be a list"],
    ],
    [
      "profile update",
      "an unknown field beside a new bullet",
      () => ({ add: [{ entryId: work.id, text: "x" }] }),
      ['"text"', "bullet"],
    ],
    [
      "profile update",
      "an unknown field in a changed entry",
      () => ({ change: [{ id: work.id, fields: { title: "Lead" } }] }),
      ['"title"', "position"],
    ],
    [
      "profile update",
      "a year as a number",
      () => ({ change: [{ id: work.id, fields: { startDate: 2021 } }] }),
      ["startDate", "must be text"],
    ],
    [
      "profile update",
      "a link that isn't a web address",
      () => ({ change: [{ id: work.id, fields: { url: "mailto:hr@acme.example" } }] }),
      ["url", "web address"],
    ],
    [
      "profile update",
      "an empty bullet",
      () => ({ change: [{ id: ran, fields: { text: " " } }] }),
      ["bullet", "remove"],
    ],
    [
      "profile update",
      "a wrong type in a replacement",
      () => ({ replace: { ...RESUME, work: [{ name: "Acme", highlights: [{ line: "x" }] }] } }),
      ["work[0].highlights[0]", "text"],
    ],
  ];

  it.each(cases)("%s refuses %s", async (command, _, input, says) => {
    const before = await stored();
    const said = await refused(command, input());
    for (const text of says) expect(said).toContain(text);
    expect(await stored()).toEqual(before);
  });
});

describe("a command that changes nothing", () => {
  it("says so and logs nothing", async () => {
    const before = await stored();
    for (const [command, input] of [
      ["profile update", { basics: { name: "Maya Fernandes" } }],
      ["application tailor", { id: app, include: [ran] }],
      ["application update", { id: app, status: "drafting" }],
    ] as const) {
      expect((await works(command, input)).changed).toEqual({});
    }
    expect(await stored()).toEqual(before);
  });
});

describe("an application that was sent", () => {
  it("refuses tailoring, says what to do, and changes nothing", async () => {
    await works("application tailor", { id: app, exclude: [ran] });
    await works("application update", { id: app, status: "applied" });
    const before = await stored();
    for (const input of [
      { exclude: [built] },
      { include: [ran] },
      { reword: [{ itemId: built, field: "text", text: "Made it" }] },
      { sectionOrder: ["skills"] },
      { template: "minimal" },
      { pageTarget: 2 },
      { autoFit: false },
    ]) {
      const answer = await refused("application tailor", { id: app, ...input });
      expect(answer).toContain("This resume was sent, so it stays as it is. Nothing was changed.");
      expect(answer).toContain(`tailory application update ${app} --status drafting`);
    }
    expect(await stored()).toEqual(before);
  });

  it("answers with the resume that was sent, until it is back in drafting", async () => {
    await works("application update", { id: app, status: "applied" });
    const { resume } = await works("application get", { id: app, resume: true });
    await works("profile update", { remove: [built], basics: { name: "Maya F." } });
    const sent = await works("application get", { id: app, resume: true });
    expect(sent.resume).toEqual(resume);
    expect(sent).not.toHaveProperty("page");

    expect(await works("application update", { id: app, status: "drafting" })).toHaveProperty(
      "page"
    );
    const drafting = await works("application get", { id: app, resume: true });
    expect(drafting.resume.basics.name).toBe("Maya F.");
    await works("application tailor", { id: app, exclude: [ran] });
  });
});

describe("what a write says it changed", () => {
  const tailor = async (input: object) =>
    (await works("application tailor", { id: app, ...input })).changed;
  const reword = (text: string) => ({ reword: [{ itemId: ran, field: "text", text }] });

  it("names what it left out, put back and reworded", async () => {
    expect(await tailor({ exclude: [built] })).toEqual({ excluded: [built] });
    expect(await tailor({ include: [built] })).toEqual({ included: [built] });
    expect(await tailor(reword("Kept it going"))).toEqual({ reworded: [ran] });
    expect(await tailor(reword("Ran it"))).toEqual({ rewordingDropped: [ran] });
    expect(await tailor({ template: "minimal" })).toEqual({ template: "minimal" });
    const keywords = `${tool}:keywords`;
    expect(await tailor({ exclude: [keywords] })).toEqual({ excluded: [keywords] });
    const shorter = { reword: [{ itemId: keywords, field: "text", text: "SQL" }] };
    expect(await tailor(shorter)).toEqual({ reworded: [keywords] });
  });

  it("puts the sections an order doesn't name after it, and the summary first", async () => {
    const first = ["summary", "references", "skills"];
    const profile = await works("profile update", { sectionOrder: ["references", "skills"] });
    expect(profile.changed.sectionOrder.slice(0, 4)).toEqual([...first, "work"]);
    await tailor({ sectionOrder: ["references", "skills"] });
    const { sectionOrder } = await tailor({ sectionOrder: ["education"] });
    expect(sectionOrder.slice(0, 5)).toEqual([
      "summary",
      "education",
      "references",
      "skills",
      "work",
    ]);
  });

  it("counts what is different in the profile, a new order included", async () => {
    const change = async (input: Record<string, unknown>) =>
      (await works("profile update", input)).changed;
    expect(await change({ remove: [built] })).toEqual({ removed: 1 });
    const { profile } = await works("profile get");
    const other = { name: "Beta", position: "Lead", startDate: "2019" };
    expect(await change({ add: [{ section: "work", entry: other }] })).toEqual({ added: 1 });
    const both = (await works("profile get")).profile;
    expect(await change({ replace: { ...both, work: [...both.work].reverse() } })).toEqual({
      reordered: true,
    });
    expect(await change({ basics: { label: "Lead" } })).toEqual({ basics: ["label"] });
    expect(profile.work).toHaveLength(1);
  });

  it("says whether the page fits only when there is a page target", async () => {
    const { page } = await works("profile update", { basics: { label: "Lead" } });
    expect(page).toMatchObject({ message: "1 page", pagesNeeded: 1 });
    expect(page).not.toHaveProperty("fits");
    expect((await works("application get", { id: app })).page).not.toHaveProperty("fits");
    const aimed = await works("application tailor", { id: app, pageTarget: 1 });
    expect(aimed.page).toMatchObject({ message: "1 page, fits", fits: true });
  });

  it("says what a new application holds, so a mistyped value shows", async () => {
    const { saved } = await works("application create", {
      company: " Lumen ",
      role: "Lead",
      jobDescription: "posting.txt", // Meant as @posting.txt.
      template: "minimal",
    });
    expect(saved).toEqual({
      company: "Lumen",
      role: "Lead",
      jobDescription: "posting.txt",
      template: "minimal",
    });
  });

  it("cuts long text short", async () => {
    const jobDescription = "Build things.".repeat(50);
    const { changed } = await works("application update", { id: app, jobDescription });
    expect(changed.jobDescription).toHaveLength(101);
    expect((await works("application get", { id: app })).jobDescription).toBe(jobDescription);
  });
});

describe("replacing the profile", () => {
  it("is a no-op with what profile get returned", async () => {
    const before = await stored();
    const { profile } = await works("profile get");
    const answer = await works("profile update", { replace: profile });
    expect(answer).toMatchObject({ changed: {}, entries: 3, bullets: 2 });
    expect(answer).not.toHaveProperty("ignoredFields");
    expect(await stored()).toEqual(before);
  });

  it("refuses two items with one id, naming it", async () => {
    const before = await stored();
    const profiles = [
      { id: link, url: "https://gitlab.com/maya" },
      { id: link, url: "https://github.com/maya" },
    ];
    const highlights = [{ id: ran, text: "New" }, ...work.highlights];
    for (const [id, input] of [
      [
        work.id,
        { replace: { ...RESUME, work: [{ ...work, name: "Copy", highlights: [] }, work] } },
      ],
      [ran, { replace: { ...RESUME, work: [{ ...work, highlights }] } }],
      [link, { replace: { ...RESUME, basics: { ...RESUME.basics, profiles } } }],
      [link, { basics: { profiles } }],
    ] as const) {
      expect(await refused("profile update", input)).toContain(`Two items have the id "${id}"`);
    }
    expect(await stored()).toEqual(before);
  });

  it("takes a JSON Resume from another app, and lists what it doesn't keep", async () => {
    const { changed, ignoredFields } = await works("profile update", {
      replace: {
        $schema: "https://example.com/schema.json",
        basics: { ...RESUME.basics, name: "Maya F.", phone: null, pronouns: "they" },
        work: [{ ...RESUME.work[0], id: 1, team: "Core", url: null }],
        meta: { version: "1" },
      },
    });
    expect(changed).toMatchObject({ basics: ["name"] });
    expect(ignoredFields.sort()).toEqual(["$schema", "basics.pronouns", "meta", "work.team"]);
    expect(getProfile(you).resume.work?.[0]).toMatchObject({ id: work.id, name: "Acme" });
  });

  it("gives the next step in the list and the application by the names it is set by", async () => {
    const day = "2027-01-06T00:00:00.000Z";
    const set = { id: app, nextStep: "Interview", nextStepAt: "2027-01-06" };
    const answer = await works("application update", set);
    expect(answer.changed).toEqual({ nextStep: "Interview", nextStepAt: day });
    const said = { nextStep: "Interview", nextStepAt: day };
    const read = await works("application get", { id: app });
    expect(read).toMatchObject(said);
    // The application is the agent's, and its next step.
    expect(read.pendingChanges).toBe(2);
    expect((await works("application list")).applications).toMatchObject([said]);

    const closed = { id: app, status: "closed", outcome: "rejected" };
    expect((await works("application update", closed)).changed).toMatchObject({
      nextStep: null,
      nextStepAt: null,
    });
    await works("application update", { id: app, status: "applied", nextStep: "Call" });
    const cleared = await works("application update", { id: app, nextStep: null });
    expect(cleared.changed).toEqual({ nextStep: null, nextStepAt: null });
    expect(await works("application get", { id: app })).not.toHaveProperty("nextStep");
  });

  const printed = async () => (await works("application get", { id: app, resume: true })).resume;

  /** Leaves out a bullet and a link, and rewords the other bullet. */
  const tailored = async () => {
    await works("application tailor", {
      id: app,
      exclude: [ran, `contact:profile:${link}`],
      reword: [{ itemId: built, field: "text", text: "Shipped it" }],
    });
    return await printed();
  };

  it("keeps what applications print when the person imports the profile's own export", async () => {
    const before = await tailored();
    const file = exportJsonResumeDocument(getProfile(you).resume);
    const imported = importProfile(you, parseJsonResumeDocument(file), "maya.json", true);
    expect(imported).toMatchObject({ ok: true, changeId: null });
    expect(await printed()).toEqual(before);
  });

  it("keeps a link's id when the links are sent again without ids", async () => {
    const before = await tailored();
    await works("profile update", {
      basics: { profiles: [...RESUME.basics.profiles, { url: "https://gitlab.com/maya" }] },
    });
    const resume = await printed();
    expect(resume.basics.profiles.slice(0, 1)).toEqual(before.basics.profiles);
    expect(resume.basics.profiles).toHaveLength(2);
  });

  it("brings an application's wording back with the bullet", async () => {
    const before = await tailored();
    await works("profile update", { remove: [built, ran] });
    const [removal] = listChanges(you, { kind: "profile" }, { limit: 1 });
    editApplication(you, app, { type: "details", notes: "Called back", seen: { notes: [""] } });
    const without = await works("application get", { id: app, resume: true });
    expect(without.resume.work[0]).not.toHaveProperty("highlights");
    expect(without.tailoring).toMatchObject({
      excluded: [`contact:profile:${link}`],
      rewordings: [],
    });

    undoChange(you, removal?.id as string);
    expect(await printed()).toEqual(before);
  });
});

it("keeps one address once when an agent writes the website or a link", async () => {
  const kept = () => {
    const { url, profiles = [] } = getProfile(you).resume.basics;
    return { url, links: profiles.map((link) => link.url) };
  };
  const both = RESUME.basics.profiles.map((link) => link.url);
  await works("profile update", { basics: { url: "maya.dev" } });
  expect(kept()).toEqual({ url: "https://maya.dev", links: ["https://github.com/maya"] });

  await works("profile update", {
    basics: { url: "github.com/maya", profiles: RESUME.basics.profiles },
  });
  expect(kept()).toEqual({ url: undefined, links: both });

  // What the person put in both places stays through a write about something else.
  const base = getProfile(you).resume;
  const typed = structuredClone(base);
  typed.basics.url = "maya.dev";
  saveProfile(you, base, typed);
  await works("profile update", { basics: { label: "Staff engineer" } });
  expect(kept()).toEqual({ url: "https://maya.dev", links: both });
});

it("keeps the ticks made in the browser while an agent tailors", async () => {
  const ticks = [built, "contact:email", "contact:location", "basics:summary"];
  const tick = () => {
    for (const itemId of ticks) {
      editApplication(you, app, { type: "include", itemId, included: false });
    }
  };
  // Called directly: over HTTP in one process, the database is done before the next request.
  await Promise.all([
    runTool("application tailor", { id: app, exclude: [ran] }, { origin: "", agent: "Codex" }),
    tick(),
  ]);
  const { excluded } = getApplication(you, app);
  expect([...excluded].sort()).toEqual([ran, ...ticks].sort());
});
