import { readFileSync } from "node:fs";

import { EMPTY_RESUME, type ResumeSchema } from "@tailory/core";
import { beforeEach, describe, expect, it } from "vitest";

import { MAX_EXPORT_BYTES, type RestoreReply, TOO_LARGE } from "../lib/restore";
import { exportFile } from "./actions";
import {
  createApplication,
  type DataContext,
  deleteApplication,
  eraseEverything,
  getProfile,
  listApplications,
  listChanges,
  listWaiting,
  readReplaced,
  replaceProfile,
  undoChange,
  undoEdits,
  updateApplication,
  updateProfile,
} from "./data";
import type { Db } from "./db";
import { handleRestore, undoFromSettings } from "./restore";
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

/** The file Settings saves. */
const exported = (ctx: DataContext) => JSON.stringify(exportFile(ctx).data, null, 2);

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

const previewOf = async (file: string) => {
  const reply = await post(file, "?preview");
  if (!reply.ok || !reply.preview) throw new Error(JSON.stringify(reply));
  return reply.preview;
};

/** Restores as Settings does: looks first, then agrees to what the dialog says will go. */
const restore = async (file: string) => {
  const { drops } = await previewOf(file);
  return post(file, drops ? `?${new URLSearchParams({ drops: drops.exportedAt })}` : "");
};

/** Undo as Settings does it, of the copy it shows. */
const undo = () => undoFromSettings(db, readReplaced(db)?.exportedAt ?? "");

let db: Db;
let you: DataContext;
let claude: DataContext;

beforeEach(() => {
  db = freshDatabase();
  you = { db, actor: { kind: "user" } };
  claude = { db, actor: { kind: "agent", client: "Claude" } };
  resetState();
  setState({ port: 0, portAsked: true, dataDir: "" }, db);
});

/** A bit of everything: kept and waiting edits, an application of each kind and a deleted one. */
const work = () => {
  replaceProfile(you, resume("Ada Lovelace", "Built the engine", "Wrote the notes"));
  updateProfile(claude, (profile) => ({
    ...profile,
    basics: { ...profile.basics, label: "Analyst" },
  }));
  const mine = createApplication(you, { company: "Stripe", role: "Engineer" });
  const line = getProfile(you).resume.work?.[0]?.highlights?.[0]?.id as string;
  updateApplication(claude, mine.id, {
    excluded: [line],
    rewordings: [{ itemId: "basics", field: "name", text: "A. Lovelace", baseText: "Ada" }],
    pageTarget: 1,
  });
  updateApplication(you, mine.id, { status: "applied", notes: "  Spoke to Grace\n" });
  updateApplication(you, mine.id, { nextStep: "Interview", nextStepAt: "2027-01-06" });
  updateApplication(claude, mine.id, { nextStep: "Call Grace" });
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
      preview: {
        summary: {
          name: "Ada Lovelace",
          entries: 1,
          applications: 3,
          // The headline, the application Linear, and Stripe's left-out line, wording, page target and next step.
          waiting: 6,
          exportedAt: JSON.parse(file).exportedAt,
        },
        // Nothing is here, so there is nothing to keep or to lose.
        undo: null,
        drops: null,
      },
    });
    expect(rows(db)).toEqual({ profile: [], applications: [], changes: [] });
  });

  // Odd enough that the rules could change them a second time.
  const ODD = [
    "2019 . . .",
    ". .",
    "mar 2021 ,.",
    "present .",
    "https://a.com/x . .",
    "https://a.com。",
    "https://a，",
    "http://a.com&now'）",
    "http://a.compresent./",
    "https://github.com/%20a%20",
    "github.com/-.\u0000.",
    "github.com/ ..",
    "x.com/a))) .",
    "a\u0000b",
    "\ud800",
    "  ß  ",
    "__proto__",
    "a\r\n\tb\u2028c",
  ];

  /** `value` in every field of a resume. */
  const filledWith = (value: string): ResumeSchema => {
    const id = "";
    const line = { id, text: value };
    const dated = { url: value, startDate: value, endDate: value, summary: value };
    return {
      basics: {
        name: value,
        label: value,
        image: value,
        email: value,
        phone: value,
        url: value,
        summary: value,
        location: {
          address: value,
          postalCode: value,
          city: value,
          countryCode: value,
          region: value,
        },
        profiles: [
          { id, network: value, username: value, url: value },
          { id, network: "", username: "", url: value },
        ],
      },
      work: [
        {
          id,
          name: value,
          position: value,
          location: value,
          description: value,
          ...dated,
          highlights: [line],
        },
      ],
      volunteer: [{ id, organization: value, position: value, ...dated, highlights: [line] }],
      education: [
        {
          id,
          institution: value,
          area: value,
          studyType: value,
          score: value,
          courses: [value],
          url: value,
          startDate: value,
          endDate: value,
        },
      ],
      awards: [{ id, title: value, date: value, awarder: value, summary: value }],
      certificates: [{ id, name: value, date: value, issuer: value, url: value }],
      publications: [
        { id, name: value, publisher: value, releaseDate: value, url: value, summary: value },
      ],
      skills: [{ id, name: value, level: value, keywords: [value] }],
      languages: [{ id, language: value, fluency: value }],
      interests: [{ id, name: value, keywords: [value] }],
      references: [{ id, name: value, reference: value }],
      projects: [
        {
          id,
          name: value,
          description: value,
          highlights: [line],
          keywords: [value],
          roles: [value],
          entity: value,
          type: value,
          startDate: value,
          endDate: value,
          url: value,
        },
      ],
    };
  };

  it("takes back whatever was saved, however odd", async () => {
    let saved = 0;
    /** Some values are refused when typed, and then there is nothing to bring back. */
    const attempt = (save: () => unknown) => {
      try {
        save();
        saved++;
      } catch {}
    };
    for (const value of ODD) {
      eraseEverything(db);
      attempt(() => updateProfile(you, () => filledWith(value)));
      // Once more, so the history holds them too.
      attempt(() => replaceProfile(you, resume("Ada Lovelace", value || "Built the engine")));
      attempt(() => updateProfile(you, () => filledWith(value)));
      attempt(() => {
        const { id } = createApplication(you, {
          company: value,
          role: value,
          postingUrl: value,
          jobDescription: value,
        });
        attempt(() => updateApplication(you, id, { notes: value }));
      });
      const before = rows(db);
      const file = exported(you);
      eraseEverything(db);

      expect(await post(file), JSON.stringify(value)).toEqual({ ok: true });
      expect(rows(db), JSON.stringify(value)).toEqual(before);
    }
    expect(saved).toBeGreaterThan(ODD.length * 2);
  });

  it("writes what an earlier build stored by the rules of this one, so it comes back", async () => {
    work();
    // Its cleaning left the dots after a date.
    db.exec("UPDATE profile SET resume = json_set(resume, '$.work[0].startDate', '2019 . . ')");
    const file = exported(you);
    eraseEverything(db);

    expect(await post(file)).toEqual({ ok: true });
    expect(getProfile(you).resume.work?.[0]?.startDate).toBe("2019");
  });

  it("takes back a bullet id that review left in two places", async () => {
    const entry = (name: string, ...lines: string[]) => ({
      id: "",
      name,
      position: "",
      highlights: lines.map((text) => ({ id: "", text })),
    });
    const jobs = (...work: ResumeSchema["work"] & object) => ({ ...resume("Ada"), work });
    replaceProfile(you, jobs(entry("A", "Moved", "Stays"), entry("B", "Other")));
    replaceProfile(claude, jobs(entry("A", "Stays"), entry("B", "Other", "Moved")));
    // Undoing only the removal keeps the move's other half.
    const [removal] = listWaiting(db, { kind: "profile" }).filter((edit) => !edit.after);
    undoEdits(you, { kind: "profile" }, removal ? [removal] : []);
    const ids = getProfile(you).resume.work?.flatMap((job) => job.highlights ?? []) ?? [];
    expect(new Set(ids.map((line) => line.id)).size).toBe(ids.length - 1);
    const before = rows(db);
    const file = exported(you);
    eraseEverything(db);

    expect(await post(file)).toEqual({ ok: true });
    expect(rows(db)).toEqual(before);
  });

  it("still takes a version 2 export written earlier, and keeps what was sent", async () => {
    // Don't write this file anew when it fails: people hold exports like it. A change to the
    // cleaning rules has to go on taking them.
    const file = readFileSync(new URL("./testing/export-v2.json", import.meta.url), "utf8");

    expect(await post(file)).toEqual({ ok: true });
    const { exportedAt: _, ...again } = JSON.parse(exported(you), (key, value) =>
      // What an application past drafting prints, and a next step. Version 2 had neither.
      key === "sent" || key === "nextStep" ? undefined : value
    );
    const { exportedAt, ...was } = JSON.parse(file);
    expect(again).toEqual({ ...was, version: 4 });
  });

  it("takes an export from before there was a next step", async () => {
    const { mine } = work();
    const file = JSON.parse(exported(you), (key, value) =>
      key === "nextStep" ? undefined : value
    );
    eraseEverything(db);

    expect(await post(JSON.stringify({ ...file, version: 3 }))).toEqual({ ok: true });
    const application = listApplications(you).find(({ id }) => id === mine);
    expect(application).toMatchObject({ company: "Stripe", status: "applied", nextStep: null });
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
        data.version = 5;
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
    ["a field no profile has", edited((data) => (data.profile.resume.nickname = "Ada")), DAMAGED],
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
    [
      "a next step that is a day alone",
      edited((data) => (stripe(data).nextStep = { text: "", at: "2027-01-06T00:00:00.000Z" })),
      DAMAGED,
    ],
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
  const agentSetsLabel = (label: string) => {
    updateProfile(claude, (profile) => ({ ...profile, basics: { ...profile.basics, label } }));
  };
  const CHANGED = "What’s here changed since you looked, so nothing was restored.";

  it("brings back what was there, with waiting changes still waiting", async () => {
    const { mine } = work();
    const before = rows(db);
    const waiting = listWaiting(db, { kind: "application", id: mine });
    const file = await fileOf("Grace Hopper");
    expect(await previewOf(file)).toMatchObject({ undo: "here", drops: null });
    await restore(file);
    expect(name()).toBe("Grace Hopper");

    expect(undo()).toEqual({ ok: true });
    expect(rows(db)).toEqual(before);
    expect(listWaiting(db, { kind: "application", id: mine })).toEqual(waiting);
  });

  it("can be undone itself, with what was changed since", async () => {
    work();
    await restore(await fileOf("Grace Hopper"));
    createApplication(you, { company: "Since", role: "Engineer" });
    const restored = rows(db);

    undo();
    expect(name()).toBe("Ada Lovelace");
    undo();
    expect(rows(db)).toEqual(restored);
  });

  it("goes back past a second restore when nothing was changed in between", async () => {
    work();
    await restore(await fileOf("The wrong file"));
    const kept = readReplaced(db)?.exportedAt;
    const right = await fileOf("The right file");
    expect(await previewOf(right)).toMatchObject({ undo: { until: kept }, drops: null });
    await restore(right);
    undo();
    expect(name()).toBe("Ada Lovelace");
  });

  it("says which copy a second restore deletes, and deletes it only once agreed", async () => {
    work();
    await restore(await fileOf("The wrong file"));
    agentSetsLabel("Admiral");
    const right = await fileOf("The right file");
    const { undo: offered, drops } = await previewOf(right);
    expect(offered).toBe("here");
    expect(drops).toMatchObject({ name: "Ada Lovelace", applications: 3 });
    const before = rows(db);
    const replaced = readReplaced(db);

    expect(await post(right)).toEqual({ ok: false, error: CHANGED });
    expect(rows(db)).toEqual(before);
    expect(readReplaced(db)).toEqual(replaced);

    expect(await restore(right)).toEqual({ ok: true });
    undo();
    expect(name()).toBe("The wrong file");
  });

  it("refuses when something changed between the look and the restore", async () => {
    work();
    await restore(await fileOf("The wrong file"));
    const right = await fileOf("The right file");
    expect((await previewOf(right)).drops).toBeNull();
    agentSetsLabel("Admiral");

    expect(await post(right)).toEqual({ ok: false, error: CHANGED });
    expect(name()).toBe("The wrong file");
    undo();
    expect(name()).toBe("Ada Lovelace");
  });

  it("warns of no loss when the file holds what the copy does", async () => {
    work();
    const original = exported(you);
    await restore(await fileOf("The wrong file"));
    agentSetsLabel("Admiral");
    expect((await previewOf(original)).drops).toBeNull();
  });

  it("refuses when the copy is another one than the page showed", async () => {
    work();
    await restore(await fileOf("Grace Hopper"));
    const shown = readReplaced(db)?.exportedAt as string;
    agentSetsLabel("Admiral");
    // Another tab restores meanwhile.
    await new Promise((resolve) => setTimeout(resolve, 5));
    await restore(await fileOf("Mary Somerville"));
    const before = rows(db);

    expect(undoFromSettings(db, shown)).toEqual({
      ok: false,
      error: "What Undo brings back changed since you looked, so nothing was undone.",
    });
    expect(rows(db)).toEqual(before);
    expect(undo()).toEqual({ ok: true });
    expect(name()).toBe("Grace Hopper");
  });

  it("isn't offered after restoring into an empty Tailory, and erasing forgets it", async () => {
    await restore(await fileOf("Grace Hopper"));
    expect(readReplaced(db)).toBeNull();
    expect(undo().ok).toBe(false);

    await restore(await fileOf("Mary Somerville"));
    expect(readReplaced(db)).not.toBeNull();
    eraseEverything(db);
    expect(readReplaced(db)).toBeNull();
  });
});
