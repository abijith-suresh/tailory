import { EMPTY_RESUME, type ResumeSchema } from "@tailory/core";
import { beforeEach, describe, expect, it } from "vitest";

import { MAX_EXPORT_BYTES, type RestoreReply, TOO_LARGE } from "../lib/restore";
import {
  createApplication,
  type DataContext,
  deleteApplication,
  eraseEverything,
  exportEverything,
  getProfile,
  keepEdits,
  listApplications,
  listChanges,
  listWaiting,
  readReplaced,
  replaceProfile,
  undoChange,
  undoRestore,
  updateApplication,
  updateProfile,
} from "./data";
import type { Db } from "./db";
import { handleRestore } from "./restore";
import { resetState, setState } from "./state";
import { freshDatabase } from "./testing/database";

const resume = (name: string, ...lines: string[]): ResumeSchema => ({
  ...structuredClone(EMPTY_RESUME),
  basics: {
    ...structuredClone(EMPTY_RESUME).basics,
    name,
    profiles: [{ id: "", network: "", username: "", url: "https://github.com/ada" }],
  },
  work: [
    {
      id: "",
      name: "Acme",
      position: "Engineer",
      startDate: "2020-01",
      highlights: lines.map((text) => ({ id: "", text })),
    },
  ],
});

/** Every row as stored, but for where the log stands in its own numbering. */
const rows = (db: Db) => {
  const all = (query: string) =>
    db
      .prepare(query)
      .all()
      .map(({ seq: _, ...row }) =>
        Object.fromEntries(
          Object.entries(row).map(([key, value]) => [
            key,
            ["resume", "data", "pending", "before"].includes(key) && value
              ? JSON.parse(value as string)
              : value,
          ])
        )
      );
  return {
    profile: all("SELECT * FROM profile"),
    applications: all("SELECT * FROM application ORDER BY id"),
    changes: all("SELECT * FROM change ORDER BY seq"),
  };
};

/** The file Settings › Data saves. */
const exported = (ctx: DataContext) => JSON.stringify(exportEverything(ctx), null, 2);

const post = async (body: string | Uint8Array, query = "") => {
  const response = await handleRestore(
    new Request(`http://127.0.0.1/restore${query}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: body as BodyInit,
    })
  );
  return (await response.json()) as RestoreReply;
};

let db: Db;
let you: DataContext;
let claude: DataContext;

beforeEach(() => {
  db = freshDatabase();
  you = { db, actor: { kind: "user" } };
  claude = { db, actor: { kind: "agent", client: "Claude" } };
  resetState();
  setState({ port: 0, dataDir: "" }, db);
});

/** A bit of everything: kept and waiting edits, an application of each kind and a deleted one. */
const work = () => {
  replaceProfile(you, resume("Ada Lovelace", "Built the engine", "Wrote the notes"));
  updateProfile(claude, (profile) => ({
    ...profile,
    basics: { ...profile.basics, label: "Analyst" },
  }));
  const mine = createApplication(you, { company: "Stripe", role: "Engineer" });
  updateApplication(you, mine.id, { status: "applied", notes: "  Spoke to Grace\n" });
  const line = getProfile(you).resume.work?.[0]?.highlights?.[0]?.id as string;
  updateApplication(claude, mine.id, {
    excluded: [line],
    rewordings: [{ itemId: "basics", field: "name", text: "A. Lovelace", baseText: "Ada" }],
    pageTarget: 1,
  });
  const theirs = createApplication(claude, { company: "Linear", role: "Designer" });
  const gone = createApplication(you, { company: "Gone", role: "Writer" });
  deleteApplication(claude, gone.id);
  const old = createApplication(you, { company: "Old", role: "Writer" });
  updateApplication(you, old.id, { archived: true, status: "closed", outcome: "rejected" });
  return { mine: mine.id, theirs: theirs.id, gone: gone.id };
};

describe("export, erase, restore", () => {
  it("gives back identical data, with the agent's changes still waiting", async () => {
    const { mine, theirs } = work();
    const before = rows(db);
    const order = listApplications(you).map((application) => application.id);
    const waiting = () => [
      listWaiting(db, { kind: "profile" }),
      listWaiting(db, { kind: "application", id: mine }),
      listWaiting(db, { kind: "application", id: theirs }),
    ];
    const were = waiting();
    const file = exported(you);
    eraseEverything(db);

    expect(await post(file)).toEqual({ ok: true });
    expect(rows(db)).toEqual(before);
    expect(listApplications(you).map((application) => application.id)).toEqual(order);
    expect(waiting()).toEqual(were);
    expect(were.every((edits) => edits.length > 0)).toBe(true);
  });

  it("keeps the history, so a change from before the export can still be undone", async () => {
    const { gone } = work();
    const deleted = listChanges(you).find((change) => change.summary.startsWith("Deleted Gone"));
    const file = exported(you);
    eraseEverything(db);
    await post(file);

    undoChange(you, deleted?.id as string);
    expect(listApplications(you).map((application) => application.id)).toContain(gone);
  });

  it("brings back an emptied profile that still waits, and a log cut to its last changes", async () => {
    replaceProfile(you, resume("Ada Lovelace", "Built the engine"));
    updateProfile(claude, () => structuredClone(EMPTY_RESUME));
    for (let count = 0; count < 40; count++) {
      createApplication(you, { company: `Company ${count}`, role: "Engineer" });
    }
    const before = rows(db);
    const file = exported(you);
    eraseEverything(db);

    expect(await post(file)).toEqual({ ok: true });
    expect(rows(db)).toEqual(before);
  });

  it("takes data stored without a field that is empty now", async () => {
    work();
    // As an earlier build stored it, before work entries had a description.
    db.exec("UPDATE profile SET resume = json_remove(resume, '$.work[0].description')");
    const file = exported(you);
    eraseEverything(db);

    expect(await post(file)).toEqual({ ok: true });
    expect(getProfile(you).resume.work?.[0]?.description).toBe("");
    expect(getProfile(you).resume.basics.name).toBe("Ada Lovelace");
  });

  it("takes a file of many megabytes", async () => {
    for (let count = 0; count < 100; count++) {
      createApplication(you, {
        company: `Company ${count}`,
        role: "Engineer",
        jobDescription: "Payments. ".repeat(10_000),
      });
    }
    const file = exported(you);
    expect(file.length).toBeGreaterThan(10_000_000);
    eraseEverything(db);

    expect(await post(file)).toEqual({ ok: true });
    expect(listApplications(you)).toHaveLength(100);
  });

  it("says what a file holds without touching anything", async () => {
    work();
    const file = exported(you);
    eraseEverything(db);

    expect(await post(file, "?preview")).toEqual({
      ok: true,
      summary: {
        name: "Ada Lovelace",
        entries: 1,
        applications: 3,
        // The headline, the application Linear, and Stripe's left-out line, wording and page target.
        waiting: 5,
        exportedAt: JSON.parse(file).exportedAt,
      },
    });
    expect(rows(db)).toEqual({ profile: [], applications: [], changes: [] });
  });
});

describe("a refused file", () => {
  const NOT_AN_EXPORT = "That isn’t a Tailory export.";
  const DAMAGED = "This export is damaged and can’t be restored.";

  // biome-ignore lint/suspicious/noExplicitAny: a test breaks the file however it likes
  type Break = (data: any) => void;
  const broken = (file: string, change: Break) => {
    const data = JSON.parse(file);
    change(data);
    return JSON.stringify(data);
  };
  const edited = (change: Break) => (file: string) => broken(file, change);
  // biome-ignore lint/suspicious/noExplicitAny: the application with a rewording
  const stripe = (data: any) =>
    data.applications.find((one: { company: string }) => one.company === "Stripe");

  const cases: [string, (file: string) => string | Uint8Array, string][] = [
    ["an empty file", () => "", NOT_AN_EXPORT],
    ["a text file", () => "Ada Lovelace\nEngineer", NOT_AN_EXPORT],
    ["a binary file", () => new Uint8Array([0x25, 0x50, 0x44, 0x46, 0xff, 0xfe]), NOT_AN_EXPORT],
    ["a JSON Resume", () => JSON.stringify(resume("Ada")), NOT_AN_EXPORT],
    ["JSON that is no object", () => "[1, 2]", NOT_AN_EXPORT],
    ["a file cut short", (file) => file.slice(0, file.length / 2), DAMAGED],
    [
      "bytes that aren't UTF-8",
      (file) => Buffer.concat([Buffer.from(file.slice(0, 500)), Buffer.from([0xff])]),
      DAMAGED,
    ],
    [
      "a newer export",
      edited((data) => {
        data.version = 3;
        data.settings = {};
      }),
      "This export is from a newer Tailory, so update Tailory to restore it.",
    ],
    [
      "an earlier export",
      edited((data) => {
        data.version = 1;
      }),
      "This export is from an earlier Tailory and can’t be restored.",
    ],
    ["a version that is no number", edited((data) => (data.version = "2")), DAMAGED],
    ["a missing part", edited((data) => delete data.changes), DAMAGED],
    ["an unknown part", edited((data) => (data.extra = true)), DAMAGED],
    ["a number for a name", edited((data) => (data.profile.resume.basics.name = 5)), DAMAGED],
    ["text for a section", edited((data) => (data.profile.resume.work = "Acme")), DAMAGED],
    ["no entry where one is", edited((data) => data.profile.resume.work.push(null)), DAMAGED],
    ["a field no entry has", edited((data) => (data.profile.resume.work[0].x = "y")), DAMAGED],
    [
      "a link that runs script",
      edited((data) => (data.profile.resume.basics.profiles[0].url = "javascript:alert(1)")),
      DAMAGED,
    ],
    ["a profile without its time", edited((data) => (data.profile.updatedAt = null)), DAMAGED],
    ["a time that is none", edited((data) => (data.profile.updatedAt = "today")), DAMAGED],
    ["an id with a path in it", edited((data) => (data.applications[0].id = "../x")), DAMAGED],
    [
      "one id on two applications",
      edited((data) => (data.applications[1].id = data.applications[0].id)),
      DAMAGED,
    ],
    ["one id on two changes", edited((data) => (data.changes[1].id = data.changes[0].id)), DAMAGED],
    ["a status there is not", edited((data) => (stripe(data).status = "hired")), DAMAGED],
    ["an offer while applied", edited((data) => (stripe(data).offer = true)), DAMAGED],
    ["a wording that is no text", edited((data) => (stripe(data).rewordings[0].text = 1)), DAMAGED],
    [
      "a change to one application that holds another",
      edited((data) => {
        const change = data.changes.findLast(
          (one: { target: { kind: string }; before: unknown }) => {
            return one.target.kind === "application" && one.before;
          }
        );
        change.before.current.id = data.applications[0].id;
        change.target.id = data.applications[1].id;
      }),
      DAMAGED,
    ],
    [
      "an accepted version of another application",
      edited((data) => (stripe(data).pending.accepted.id = "another")),
      DAMAGED,
    ],
    [
      "an accepted version that is no application",
      edited((data) => (stripe(data).pending.accepted = {})),
      DAMAGED,
    ],
    [
      "more changes than are kept",
      edited((data) => {
        data.changes = Array.from({ length: 31 }, (_, at) => ({ ...data.changes[0], id: `${at}` }));
      }),
      DAMAGED,
    ],
    [
      "JSON nested deeper than it can be walked",
      (file) =>
        file.replace('"basics"', `"deep": ${"[".repeat(100_000)}${"]".repeat(100_000)}, "basics"`),
      DAMAGED,
    ],
  ];

  it.each(cases)("changes nothing: %s", async (_, breakIt, message) => {
    work();
    const file = exported(you);
    eraseEverything(db);
    replaceProfile(you, resume("Grace Hopper", "Found the bug"));
    const before = rows(db);

    for (const query of ["?preview", ""]) {
      expect(await post(breakIt(file), query)).toEqual({ ok: false, error: message });
    }
    expect(rows(db)).toEqual(before);
    expect(readReplaced(db)).toBeNull();
  });

  it("is not read past the size limit", async () => {
    let read = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull: (controller) => {
        read += 10_000_000;
        controller.enqueue(new Uint8Array(10_000_000));
      },
    });
    const request = (headers: Record<string, string>, body: ReadableStream<Uint8Array>) =>
      new Request("http://127.0.0.1/restore", {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body,
        duplex: "half",
      } as RequestInit);

    const streamed = await handleRestore(request({}, endless));
    expect(streamed.status).toBe(413);
    expect(await streamed.json()).toEqual({ ok: false, error: TOO_LARGE });
    expect(read).toBeLessThanOrEqual(MAX_EXPORT_BYTES + 30_000_000);

    let pulled = false;
    const declared = await handleRestore(
      request(
        { "content-length": String(MAX_EXPORT_BYTES + 1) },
        new ReadableStream(
          {
            pull: () => {
              pulled = true;
            },
          },
          { highWaterMark: 0 }
        )
      )
    );
    expect(declared.status).toBe(413);
    expect(pulled).toBe(false);
  });

  it("is only taken as JSON by POST, which another site's page can't send", async () => {
    replaceProfile(you, resume("Ada Lovelace", "Built the engine"));
    const file = exported(you);
    eraseEverything(db);
    for (const init of [
      { method: "POST", headers: { "content-type": "text/plain" }, body: file },
      { method: "GET" },
    ]) {
      const response = await handleRestore(new Request("http://127.0.0.1/restore", init));
      expect(response.status).toBe(405);
    }
    expect(rows(db).profile).toEqual([]);
  });

  it("changes nothing when writing it fails halfway", async () => {
    work();
    const file = exported(you);
    eraseEverything(db);
    replaceProfile(you, resume("Grace Hopper", "Found the bug"));
    await post(exported(you));
    const before = rows(db);
    const replaced = readReplaced(db);
    // The profile and two applications are written by the time the database refuses the third.
    db.exec(`
      CREATE TEMP TRIGGER fail BEFORE INSERT ON application WHEN NEW.company = 'Stripe'
      BEGIN SELECT RAISE(ABORT, 'no room'); END
    `);

    await expect(post(file)).rejects.toThrow("no room");
    expect(rows(db)).toEqual(before);
    expect(readReplaced(db)).toEqual(replaced);
  });
});

describe("undoing a restore", () => {
  const fileOf = async (name: string) => {
    const other = freshDatabase();
    replaceProfile({ db: other, actor: { kind: "user" } }, resume(name, "A line"));
    return exported({ db: other, actor: { kind: "user" } });
  };
  const name = () => getProfile(you).resume.basics.name;

  it("brings back what was there, with waiting changes still waiting", async () => {
    const { mine } = work();
    const before = rows(db);
    const waiting = listWaiting(db, { kind: "application", id: mine });
    await post(await fileOf("Grace Hopper"));
    expect(name()).toBe("Grace Hopper");

    undoRestore(db);
    expect(rows(db)).toEqual(before);
    expect(listWaiting(db, { kind: "application", id: mine })).toEqual(waiting);
  });

  it("can be undone itself, with what was changed since", async () => {
    work();
    await post(await fileOf("Grace Hopper"));
    createApplication(you, { company: "Since", role: "Engineer" });
    const restored = rows(db);

    undoRestore(db);
    expect(name()).toBe("Ada Lovelace");
    undoRestore(db);
    expect(rows(db)).toEqual(restored);
  });

  it("goes back past a second restore when nothing was changed in between", async () => {
    work();
    await post(await fileOf("The wrong file"));
    await post(await fileOf("The right file"));
    undoRestore(db);
    expect(name()).toBe("Ada Lovelace");
  });

  it("goes back one restore once something was changed", async () => {
    work();
    await post(await fileOf("Grace Hopper"));
    updateProfile(claude, (profile) => ({
      ...profile,
      basics: { ...profile.basics, label: "Admiral" },
    }));
    keepEdits(you, { kind: "profile" }, listWaiting(db, { kind: "profile" }));
    await post(await fileOf("Mary Somerville"));

    undoRestore(db);
    expect(name()).toBe("Grace Hopper");
    expect(getProfile(you).resume.basics.label).toBe("Admiral");
  });

  it("isn't offered after restoring into an empty Tailory, and erasing forgets it", async () => {
    await post(await fileOf("Grace Hopper"));
    expect(readReplaced(db)).toBeNull();
    expect(() => undoRestore(db)).toThrow("no restore to undo");

    await post(await fileOf("Mary Somerville"));
    expect(readReplaced(db)).not.toBeNull();
    eraseEverything(db);
    expect(readReplaced(db)).toBeNull();
  });
});
