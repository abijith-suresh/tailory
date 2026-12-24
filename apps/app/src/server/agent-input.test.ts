import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import path from "node:path";
import { exportJsonResumeString, parseJsonResumeString } from "@tailory/core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { announceServer, runAgentCommand, runTool } from "./agent-cli";
import { standardDataDir } from "./config";
import {
  type DataContext,
  eraseEverything,
  getApplication,
  getProfile,
  listChanges,
  undoChange,
} from "./data";
import { lockFile } from "./db";
import { editApplication } from "./pages";
import { importProfile } from "./profile-page";
import { setAgentKey } from "./runtime";
import { startTestServer, type TestServer } from "./testing/server";

// What an agent sends either happens or is refused. Driven through `tailory <command>` against a
// running server, beside the person's own edits in the browser.

const KEY = "test-key-test-key-test-key";
const home = mkdtempSync(path.join(tmpdir(), "tailory-input-"));
const env = { XDG_DATA_HOME: home, TAILORY_AGENT: "Claude Code" };
let server: TestServer;
let forget: () => void;
let you: DataContext;

beforeAll(async () => {
  server = await startTestServer();
  setAgentKey(KEY);
  const dataDir = standardDataDir(process.platform, env, "/nowhere");
  forget = announceServer(dataDir, server.url, KEY);
  writeFileSync(lockFile(dataDir), JSON.stringify({ pid: process.pid, hostname: hostname() }));
  you = { db: server.database.db, actor: { kind: "user" } };
});

afterAll(async () => {
  forget();
  await server.close();
  rmSync(home, { recursive: true, force: true });
});

const tailory = async (command: string, input: object = {}) => {
  let out = "";
  let err = "";
  const code = await runAgentCommand([command, "--input", JSON.stringify(input)], env, {
    out: (text) => {
      out += text;
    },
    err: (text) => {
      err += text;
    },
    stdin: async () => "",
  });
  const data = code === 0 ? JSON.parse(out.slice(out.indexOf("\n") + 1)) : null;
  return { code, out, err, data };
};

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
};

let app: string;
let work: { id: string; highlights: { id: string }[] };
let built: string;
let ran: string;
let link: string;

beforeEach(async () => {
  await eraseEverything(you.db);
  await tailory("update-profile", { replace: RESUME });
  const { profile } = (await tailory("get-profile")).data;
  work = profile.work[0];
  [built, ran] = work.highlights.map((bullet) => bullet.id) as [string, string];
  link = profile.basics.profiles[0].id;
  const created = await tailory("create-application", { company: "Lumen", role: "Lead" });
  app = created.data.application.id;
});

/** Everything stored, to show a refused command changed none of it. */
const stored = async () => ({
  profile: await getProfile(you),
  application: await getApplication(you, app),
  changes: await listChanges(you),
});

describe("input a command doesn't take", () => {
  const cases: [string, string, () => object, string[]][] = [
    ["get-profile", "any field", () => ({ full: true }), ['"full"']],
    ["list-applications", "an unknown field", () => ({ search: "x" }), ['"search"', "query"]],
    [
      "create-application",
      "an unknown field",
      () => ({ company: "A", role: "B", url: "https://a.example" }),
      ['"url"', "postingUrl"],
    ],
    ["get-application", "an unknown field", () => ({ id: app, full: true }), ['"full"', "id"]],
    [
      "tailor-application",
      "an unknown field",
      () => ({ id: app, excludes: [ran], pageTraget: 1 }),
      ['"excludes"', '"pageTraget"', "exclude,", "pageTarget"],
    ],
    [
      "tailor-application",
      "an unknown field of a rewording",
      () => ({ id: app, reword: [{ itemId: ran, field: "text", text: "x", old: "y" }] }),
      ['"old"', "itemId"],
    ],
    ["update-application", "an unknown field", () => ({ id: app, note: "x" }), ['"note"', "notes"]],
    [
      "update-application",
      "an outcome on an open application",
      () => ({ id: app, outcome: "rejected" }),
      ["outcome", "closed"],
    ],
    [
      "update-application",
      "an offer on a draft",
      () => ({ id: app, offer: true }),
      ["offer", "interviewing"],
    ],
    ["export-resume", "an unknown field", () => ({ id: "x" }), ['"id"', "applicationId"]],
    ["update-profile", "a JSON Resume outside replace", () => RESUME, ['"work"', "replace"]],
    [
      "update-profile",
      "an unknown field in basics",
      () => ({ basics: { headline: "x" } }),
      ['"headline"', "label"],
    ],
    [
      "update-profile",
      "an unknown field in a link",
      () => ({ basics: { profiles: [{ link: "https://a.example" }] } }),
      ['"link"', "url"],
    ],
    [
      "update-profile",
      "null for a text",
      () => ({ basics: { name: null } }),
      ["basics.name", "string"],
    ],
    [
      "update-profile",
      "an unknown field in a new entry",
      () => ({ add: [{ section: "work", entry: { name: "B", company: "B" } }] }),
      ['"company"', "position", "highlights"],
    ],
    [
      "update-profile",
      "an unknown field beside a new bullet",
      () => ({ add: [{ entryId: work.id, text: "x" }] }),
      ['"text"', "bullet"],
    ],
    [
      "update-profile",
      "an unknown field in a changed entry",
      () => ({ change: [{ id: work.id, fields: { title: "Lead" } }] }),
      ['"title"', "position"],
    ],
    [
      "update-profile",
      "a year as a number",
      () => ({ change: [{ id: work.id, fields: { startDate: 2021 } }] }),
      ["startDate", "string"],
    ],
    [
      "update-profile",
      "a link that isn't a web address",
      () => ({ change: [{ id: work.id, fields: { url: "mailto:hr@acme.example" } }] }),
      ["url", "web address"],
    ],
    [
      "update-profile",
      "an empty bullet",
      () => ({ change: [{ id: ran, fields: { text: " " } }] }),
      ["bullet", "remove"],
    ],
    [
      "update-profile",
      "a wrong type in a replacement",
      () => ({ replace: { ...RESUME, work: [{ name: "Acme", highlights: [{ line: "x" }] }] } }),
      ["work[0].highlights[0]", "text"],
    ],
  ];

  it.each(cases)("%s refuses %s", async (command, _, input, says) => {
    const before = await stored();
    const { code, out, err } = await tailory(command, input());
    expect({ code, out }).toEqual({ code: 1, out: "" });
    for (const text of says) expect(err).toContain(text);
    expect(await stored()).toEqual(before);
  });
});

describe("a call that changes nothing", () => {
  it("says so and logs nothing", async () => {
    const before = await stored();
    for (const [command, input] of [
      ["update-profile", {}],
      ["update-profile", { basics: { name: "Maya Fernandes" } }],
      ["tailor-application", { id: app }],
      ["tailor-application", { id: app, include: [ran] }],
      ["update-application", { id: app, status: "drafting" }],
    ] as const) {
      const { code, out, data } = await tailory(command, input);
      expect({ code, changed: data.changed }).toEqual({ code: 0, changed: false });
      expect(out).toMatch(/^Nothing changed/);
    }
    expect(await stored()).toEqual(before);
  });
});

describe("replacing the profile", () => {
  it("is a no-op with what get-profile returned", async () => {
    const before = await stored();
    const { profile } = (await tailory("get-profile")).data;
    const { data } = await tailory("update-profile", { replace: profile });
    expect(data).toMatchObject({ changed: false, entries: 2, bullets: 2, ignoredFields: [] });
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
      const { code, err } = await tailory("update-profile", input);
      expect(code).toBe(1);
      expect(err).toContain(`Two items have the id "${id}"`);
    }
    expect(await stored()).toEqual(before);
  });

  it("takes a JSON Resume from another app, and lists what it doesn't keep", async () => {
    const { data, out } = await tailory("update-profile", {
      replace: {
        $schema: "https://example.com/schema.json",
        basics: { ...RESUME.basics, name: "Maya F.", phone: null, pronouns: "they" },
        work: [{ ...RESUME.work[0], id: 1, team: "Core", url: null }],
        meta: { version: "1" },
      },
    });
    expect(data.changed).toBe(true);
    expect([...data.ignoredFields].sort()).toEqual([
      "$schema",
      "basics.pronouns",
      "meta",
      "work.team",
    ]);
    expect(out).toContain("work.team");
    expect((await getProfile(you)).resume.work?.[0]).toMatchObject({ id: work.id, name: "Acme" });
  });

  /** Leaves out a bullet and a link, and rewords the other bullet. */
  const tailored = async () => {
    await tailory("tailor-application", {
      id: app,
      exclude: [ran, `contact:profile:${link}`],
      reword: [{ itemId: built, field: "text", text: "Shipped it" }],
    });
    return (await tailory("get-application", { id: app })).data.resume;
  };

  it("keeps what applications print when the person imports the profile's own export", async () => {
    const printed = await tailored();
    const file = exportJsonResumeString((await getProfile(you)).resume);
    const imported = await importProfile(you, parseJsonResumeString(file), "maya.json");
    expect(imported).toMatchObject({ ok: true, changed: false });
    expect((await tailory("get-application", { id: app })).data.resume).toEqual(printed);
  });

  it("keeps a link's id when the links are sent again without ids", async () => {
    const printed = await tailored();
    await tailory("update-profile", {
      basics: { profiles: [...RESUME.basics.profiles, { url: "https://gitlab.com/maya" }] },
    });
    const { resume } = (await tailory("get-application", { id: app })).data;
    expect(resume.basics.profiles.slice(0, 1)).toEqual(printed.basics.profiles);
    expect(resume.basics.profiles).toHaveLength(2);
  });

  it("brings an application's wording back with the bullet", async () => {
    const printed = await tailored();
    await tailory("update-profile", { remove: [built, ran] });
    const [removal] = await listChanges(you, { kind: "profile" }, { limit: 1 });
    await editApplication(you, app, { type: "details", notes: "Called back" });
    const without = (await tailory("get-application", { id: app })).data;
    expect(without.resume.work[0].highlights).toEqual([]);
    expect(without.tailoring).toMatchObject({
      excluded: [`contact:profile:${link}`],
      rewordings: [],
    });

    await undoChange(you, removal?.id as string);
    expect((await tailory("get-application", { id: app })).data.resume).toEqual(printed);
  });
});

it("keeps the ticks made in the browser while an agent tailors", async () => {
  const ticks = [built, "contact:email", "contact:location", "basics:summary"];
  const tick = async () => {
    for (const itemId of ticks) {
      await editApplication(you, app, { type: "include", itemId, included: false });
    }
  };
  // Called directly: over HTTP in one process, the database is done before the next request.
  await Promise.all([
    runTool("tailor_application", { id: app, exclude: [ran] }, { origin: "", agent: "Codex" }),
    tick(),
  ]);
  const { excluded } = await getApplication(you, app);
  expect([...excluded].sort()).toEqual([ran, ...ticks].sort());
});
