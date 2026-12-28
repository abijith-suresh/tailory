import { readFileSync } from "node:fs";

import { EMPTY_RESUME, type ResumeSchema } from "@tailory/core";
import { beforeEach, describe, expect, it } from "vitest";

import { databaseFile } from "../shared/runtime";
import { exportFile as exportAll } from "./actions";
import { getApplicationPage } from "./application-page";
import {
  createApplication,
  type DataContext,
  deleteApplication,
  eraseEverything,
  getApplication,
  getProfile,
  listChanges,
  listWaiting,
  readReplaced,
  replaceProfile,
  updateApplication,
  updateProfile,
} from "./data";
import { openDatabase } from "./db";
import { exportFile } from "./downloads";
import { editApplication, getBoardView, getCard } from "./pages";
import { handleRestore, undoFromSettings } from "./restore";
import { answerReview, reviewApplication, takeBackChange } from "./review";
import { resetState, setState } from "./state";
import { rewordInProfile } from "./tailor-page";
import { freshDatabase } from "./testing/database";

// A resume is kept as it was sent once its application leaves drafting.

const LINES = ["Shipped the analytical engine", "Wrote the first program", "Ran the numbers"];

const profile = (): ResumeSchema => ({
  ...structuredClone(EMPTY_RESUME),
  basics: { ...structuredClone(EMPTY_RESUME).basics, name: "Ada Lovelace", label: "Engineer" },
  work: [
    {
      id: "",
      name: "Acme",
      position: "Engineer",
      startDate: "2020",
      highlights: LINES.map((text) => ({ id: "", text })),
    },
    { id: "", name: "Globex", position: "Analyst", startDate: "2015", highlights: [] },
  ],
  skills: [{ id: "", name: "Mathematics", keywords: [] }],
});

let you: DataContext;
let claude: DataContext;
let ids: { work: string; first: string; second: string; third: string };

const start = (ctx: DataContext) => {
  you = ctx;
  claude = { ...ctx, actor: { kind: "agent", client: "Claude" } };
  resetState();
  setState({ port: 0, portAsked: true, dataDir: "" }, ctx.db);
};

beforeEach(() => {
  start({ db: freshDatabase(), actor: { kind: "user" } });
  const [work] = replaceProfile(you, profile()).resume.work ?? [];
  const [first, second, third] = (work?.highlights ?? []).map(({ id }) => id);
  ids = { work: work?.id, first, second, third } as typeof ids;
});

/** An application that leaves out the second line and has its own words for the first. */
const tailored = (company = "Stripe") => {
  const { id } = createApplication(you, { company, role: "Engineer" });
  const [baseText = ""] = LINES;
  updateApplication(you, id, {
    excluded: [ids.second],
    rewordings: [{ itemId: ids.first, field: "text", text: "Shipped the engine", baseText }],
    pageTarget: 1,
  });
  return id;
};

const move = (id: string, status: string, outcome?: string) => {
  const moved = editApplication(you, id, { type: "status", status, ...(outcome && { outcome }) });
  if (!moved.ok) throw new Error(moved.error);
  return moved.value.changeId as string;
};
const undo = (changeId: string) =>
  expect(takeBackChange(you, changeId)).toMatchObject({ ok: true });

const jsonOf = async (id: string) => String((await exportFile(id, "json")).body);
/** A PDF without what differs from one time it is made to the next. */
const pdfOf = async (id: string) =>
  String((await exportFile(id, "pdf")).body.toString("latin1"))
    .replace(/\(D:\d+Z\)/, "")
    .replace(/\/ID \[[^\]]*\]/, "");
const everywhere = async (id: string) => ({
  json: await jsonOf(id),
  pdf: await pdfOf(id),
  page: (await getApplicationPage(you, id))?.pdf,
  card: await getCard(you, id),
});

/** Every way the profile changes under an application. */
const PROFILE_CHANGES: [string, () => unknown][] = [
  [
    "adding an entry",
    () =>
      updateProfile(you, (resume) => ({
        ...resume,
        awards: [{ id: "", title: "Engineer of the year" }],
      })),
  ],
  [
    "editing a line that is reworded and one that isn't",
    () =>
      updateProfile(you, (resume) => {
        for (const line of resume.work?.[0]?.highlights ?? []) line.text += ", twice";
        return resume;
      }),
  ],
  ["removing an entry", () => updateProfile(you, (resume) => ({ ...resume, work: [] }))],
  [
    "changing the section order",
    () => updateProfile(you, (resume) => ({ ...resume, sectionOrder: ["skills", "work"] })),
  ],
  [
    "an agent's change",
    () =>
      updateProfile(claude, (resume) => ({
        ...resume,
        basics: { ...resume.basics, name: "A. Lovelace" },
      })),
  ],
  [
    "replacing the profile",
    () =>
      replaceProfile(you, {
        ...structuredClone(EMPTY_RESUME),
        basics: { ...structuredClone(EMPTY_RESUME).basics, name: "Grace Hopper" },
      }),
  ],
];

describe("a sent resume", () => {
  it("prints the same, wherever it is shown or exported, whatever the profile becomes", async () => {
    const id = tailored();
    const drafted = { json: await jsonOf(id), pdf: await pdfOf(id) };
    move(id, "applied");
    const sent = await everywhere(id);
    // What it printed while drafting is what is kept.
    expect(sent).toMatchObject(drafted);
    const { print } = getBoardView(you).rows[0] ?? {};

    for (const [what, change] of PROFILE_CHANGES) {
      change();
      expect(await everywhere(id), what).toEqual(sent);
      expect(getBoardView(you).rows[0]?.print, what).toBe(print);
    }
    // An open or archived one stays the same as it moves on.
    move(id, "interviewing");
    move(id, "closed", "rejected");
    editApplication(you, id, { type: "archive", archived: true });
    expect(await everywhere(id)).toEqual(sent);
  });

  it("follows the profile again in drafting, with its own tailoring", async () => {
    const id = tailored();
    move(id, "applied");
    updateProfile(you, (resume) => {
      const [work] = resume.work ?? [];
      const last = work?.highlights?.[2];
      if (last) last.text = "Ran every number";
      return resume;
    });
    expect(await jsonOf(id)).not.toContain("Ran every number");

    move(id, "drafting");
    const document = JSON.parse(await jsonOf(id));
    expect(document.work[0].highlights).toEqual(["Shipped the engine", "Ran every number"]);
    expect(getApplication(you, id)).toMatchObject({ sent: null, appliedAt: null, pageTarget: 1 });

    // Sent again, it is what it is now that is kept.
    move(id, "applied");
    replaceProfile(you, profile());
    expect(await jsonOf(id)).toContain("Ran every number");
  });

  it("is as if it was never sent once the move is undone", async () => {
    const id = tailored();
    const before = getApplication(you, id);
    const moved = move(id, "applied");
    undo(moved);
    const { updatedAt: _, ...now } = getApplication(you, id);
    expect(before).toMatchObject(now);
    updateProfile(you, (resume) => ({ ...resume, skills: [{ id: "", name: "Poetry" }] }));
    expect(await jsonOf(id)).toContain("Poetry");
  });

  it("comes back as it was when a move back to drafting, or a delete, is undone", async () => {
    const id = tailored();
    move(id, "applied");
    const sent = await everywhere(id);
    const { appliedAt } = getApplication(you, id);
    replaceProfile(you, { ...profile(), skills: [] });

    const back = move(id, "drafting");
    expect(await jsonOf(id)).not.toBe(sent.json);
    // Tailoring done meanwhile is there for the next time, and not in what was sent.
    editApplication(you, id, { type: "template", templateId: "minimal" });
    editApplication(you, id, { type: "fit", pageTarget: 3 });
    undo(back);
    expect(await everywhere(id)).toEqual(sent);
    expect(getApplication(you, id)).toMatchObject({ appliedAt, templateId: "minimal" });

    deleteApplication(you, id);
    undo(listChanges(you)[0]?.id as string);
    expect(await everywhere(id)).toEqual(sent);
  });

  it("isn't edited, while the job, the status and the notes are", () => {
    const id = tailored();
    move(id, "applied");
    const before = getApplication(you, id);
    const changes = listChanges(you);
    const line = { itemId: ids.third, field: "text", text: "Ran them all", seen: [LINES[2]] };
    for (const edit of [
      { type: "include", itemId: ids.third, included: false },
      { type: "include", itemId: ids.second, included: true },
      { type: "reword", ...line },
      { type: "move-section", section: "skills", above: "work" },
      { type: "template", templateId: "minimal" },
      { type: "fit", pageTarget: 2 },
    ]) {
      expect(editApplication(you, id, edit), edit.type).toEqual({
        ok: false,
        error: "This resume was sent, so it stays as it is. Move it back to Drafting to change it.",
      });
    }
    // "Save to profile too" would change the profile first.
    expect(rewordInProfile(you, id, line)).toMatchObject({ ok: false });
    expect(getProfile(you).resume.work?.[0]?.highlights?.[2]?.text).toBe(LINES[2]);
    expect(() => updateApplication(you, id, { autoFit: false })).toThrow("was sent");
    expect(getApplication(you, id)).toEqual(before);
    expect(listChanges(you)).toEqual(changes);

    const details = { company: "Stripe Inc", notes: "Call on Monday" };
    const seen = { company: ["Stripe"], notes: [""] };
    const undated = {
      type: "details",
      appliedAt: "",
      seen: { appliedAt: [before.appliedAt?.slice(0, 10)] },
    };
    expect(editApplication(you, id, undated)).toMatchObject({ ok: true });
    expect(getApplication(you, id)).toMatchObject({ appliedAt: null, sent: before.sent });
    expect(editApplication(you, id, { type: "details", ...details, seen })).toMatchObject({
      ok: true,
    });
    expect(getApplication(you, id)).toMatchObject({ ...details, sent: before.sent });
  });

  it("is kept though there was nothing in it", async () => {
    replaceProfile(you, structuredClone(EMPTY_RESUME));
    const { id } = createApplication(you, { company: "Stripe", role: "Engineer" });
    move(id, "applied");
    replaceProfile(you, profile());
    expect(await getApplicationPage(you, id)).toMatchObject({
      pdf: null,
      printError: "It was empty when it was sent.",
      allLeftOut: false,
    });
  });
});

describe("changes waiting for review when a resume is sent", () => {
  const answer = (id: string, verdict: "keep" | "undo", group?: string) => {
    const items = reviewApplication(you, id).filter((item) => !group || item.path[0] === group);
    expect(items.length).toBeGreaterThan(0);
    return answerReview(you, verdict, {
      target: { kind: "application", id },
      items: items.map(({ path, version }) => ({ path, version })),
    });
  };
  const waiting = (id: string) => reviewApplication(you, id).map(({ path }) => path[0]);

  it("are in it and go on waiting: Keep takes them, and Undo needs it in drafting", async () => {
    const id = tailored();
    updateApplication(claude, id, { excluded: [ids.second, ids.third], notes: "Referred" });
    move(id, "applied");
    const sent = await everywhere(id);
    expect(sent.json).not.toContain(LINES[2]);
    expect(waiting(id).sort()).toEqual(["excluded", "notes"]);

    expect(answer(id, "undo", "excluded")).toEqual({
      ok: false,
      error: "This resume was sent, so it stays as it is. Move it back to Drafting to change it.",
    });
    expect(waiting(id).sort()).toEqual(["excluded", "notes"]);
    // What isn't the resume can still be undone.
    expect(answer(id, "undo", "notes")).toMatchObject({ ok: true });
    expect(getApplication(you, id).notes).toBe("");

    const kept = answer(id, "keep");
    expect(kept).toMatchObject({ ok: true });
    expect(waiting(id)).toEqual([]);
    expect(await everywhere(id)).toEqual(sent);
    if (kept.ok) undo(kept.value.changeId as string);

    move(id, "drafting");
    expect(answer(id, "undo", "excluded")).toMatchObject({ ok: true });
    expect(await jsonOf(id)).toContain(LINES[2]);
  });

  it("are in it when they wait in the profile, and undoing them there leaves it", async () => {
    const id = tailored();
    updateProfile(claude, (resume) => ({ ...resume, skills: [{ id: "", name: "Poetry" }] }));
    move(id, "applied");
    const sent = await everywhere(id);
    expect(sent.json).toContain("Poetry");
    const items = listWaiting(you.db, { kind: "profile" });
    expect(answerReview(you, "undo", { target: { kind: "profile" }, items })).toMatchObject({
      ok: true,
    });
    expect(getProfile(you).resume.skills?.[0]?.name).toBe("Mathematics");
    expect(await everywhere(id)).toEqual(sent);
  });

  it("can be the move itself, which Undo takes back with the resume it kept", async () => {
    const id = tailored();
    updateApplication(claude, id, { excluded: [ids.second, ids.third] });
    updateApplication(claude, id, { status: "applied" });
    replaceProfile(you, { ...profile(), skills: [{ id: "", name: "Poetry" }] });
    expect(await jsonOf(id)).not.toContain("Poetry");
    // The tailoring and the move at once, as Undo all does.
    expect(answer(id, "undo")).toMatchObject({ ok: true });
    expect(getApplication(you, id)).toMatchObject({ status: "drafting", sent: null });
    expect(getApplication(you, id).excluded).toEqual([ids.second]);
    expect(await jsonOf(id)).toContain("Poetry");
  });

  it("can be a move back to drafting, which Undo takes back to the resume that was sent", async () => {
    const id = tailored();
    move(id, "applied");
    const sent = await everywhere(id);
    replaceProfile(you, { ...profile(), skills: [{ id: "", name: "Poetry" }] });
    updateApplication(claude, id, { status: "drafting" });
    expect(await jsonOf(id)).toContain("Poetry");
    expect(answer(id, "undo")).toMatchObject({ ok: true });
    expect(await everywhere(id)).toEqual(sent);
  });

  it("say so when an agent sent it again with another resume, on the same day", async () => {
    const id = tailored();
    move(id, "applied");
    const sent = await everywhere(id);
    replaceProfile(you, { ...profile(), skills: [{ id: "", name: "Poetry" }] });
    updateApplication(claude, id, { status: "drafting" });
    updateApplication(claude, id, { templateId: "minimal" });
    updateApplication(claude, id, { status: "applied" });
    expect(await jsonOf(id)).toContain("Poetry");
    expect(reviewApplication(you, id)).toContainEqual(
      expect.objectContaining({ title: "sent it again with a new resume" })
    );
    // Undo all brings back the resume and the tailoring together.
    expect(answer(id, "undo")).toMatchObject({ ok: true });
    expect(await everywhere(id)).toEqual(sent);
    expect(getApplication(you, id).templateId).toBe("modern");
    expect(reviewApplication(you, id)).toEqual([]);
  });
});

describe("a resume sent before Tailory kept them", () => {
  /** The database as version 3 of the schema had it: nothing kept for what was sent. */
  const asBefore = (db: DataContext["db"]) => {
    const without = (value: unknown): unknown => {
      if (Array.isArray(value)) return value.map(without);
      if (!value || typeof value !== "object") return value;
      return Object.fromEntries(
        Object.entries(value)
          .filter(([key]) => key !== "sent")
          .map(([key, part]) => [key, without(part)])
      );
    };
    for (const [table, columns] of [
      ["application", ["data", "pending"]],
      ["change", ["before"]],
      ["replaced", ["data"]],
    ] as const) {
      for (const row of db.prepare(`SELECT rowid AS at, * FROM ${table}`).all()) {
        for (const column of columns) {
          if (!row[column]) continue;
          const json = JSON.stringify(without(JSON.parse(row[column] as string)));
          db.prepare(`UPDATE ${table} SET ${column} = ? WHERE rowid = ?`).run(
            json,
            row.at as number
          );
        }
      }
    }
    db.exec("PRAGMA user_version = 3");
  };
  const folderOf = ({ db }: DataContext) => (db.location() as string).replace(/[^/\\]*$/, "");

  it("keeps what it prints when its data folder is first opened, and loses nothing", async () => {
    const applied = tailored("Applied");
    move(applied, "applied");
    updateApplication(claude, applied, { status: "interviewing", notes: "Call on Monday" });
    const archived = tailored("Archived");
    move(archived, "closed", "withdrawn");
    editApplication(you, archived, { type: "archive", archived: true });
    const drafting = tailored("Drafting");
    const gone = tailored("Gone");
    move(gone, "applied");
    deleteApplication(you, gone);
    const deleted = listChanges(you)[0]?.id as string;

    const all = [applied, archived, drafting];
    const json = await Promise.all(all.map(jsonOf));
    const was = JSON.stringify(exportAll(you).data);
    asBefore(you.db);
    const folder = folderOf(you);
    expect(databaseFile(folder)).toBe(you.db.location());
    you.db.close();

    const db = openDatabase(folder);
    start({ db, actor: { kind: "user" } });
    const again = JSON.stringify(exportAll(you).data);
    const timeless = (text: string) => text.replace(/"exportedAt":"[^"]*"/, "");
    expect(timeless(again)).toBe(timeless(was));

    updateProfile(you, (resume) => ({ ...resume, work: [] }));
    const now = await Promise.all(all.map(jsonOf));
    expect(now.slice(0, 2)).toEqual(json.slice(0, 2));
    expect(now[2]).not.toBe(json[2]);
    // Answers and undos from before go on working, with the same resume.
    const items = reviewApplication(you, applied);
    expect(items.map(({ title }) => title)).toEqual([
      "added the notes",
      "moved it to Interviewing",
    ]);
    const target = { kind: "application", id: applied } as const;
    expect(answerReview(you, "undo", { target, items })).toMatchObject({ ok: true });
    expect(getApplication(you, applied)).toMatchObject({ status: "applied", notes: "" });
    expect(await jsonOf(applied)).toBe(json[0]);
    undo(deleted);
    expect(getApplication(you, gone).sent?.resume.work).toHaveLength(2);

    // Only the first time: opening it again leaves what is kept.
    const kept = getApplication(you, applied).sent;
    db.close();
    const third = openDatabase(folder);
    start({ db: third, actor: { kind: "user" } });
    expect(getApplication(you, applied).sent).toEqual(kept);
    third.close();
  });

  const post = (body: string) =>
    handleRestore(
      new Request("http://127.0.0.1/restore", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
      })
    ).then((response) => response.json());

  it("keeps it from the profile in a version 2 export", async () => {
    eraseEverything(you.db);
    const file = readFileSync(new URL("./testing/export-v2.json", import.meta.url), "utf8");
    expect(await post(file)).toEqual({ ok: true });
    const { applications } = exportAll(you).data;
    const sent = applications.filter(({ status }) => status !== "drafting");
    expect(sent).toHaveLength(2);
    const before = await Promise.all(sent.map(({ id }) => jsonOf(id)));
    expect(before[0]).toContain(JSON.parse(file).profile.resume.basics.name);
    replaceProfile(you, profile());
    expect(await Promise.all(sent.map(({ id }) => jsonOf(id)))).toEqual(before);
  });

  it("goes along in an export, and in what a restore replaced", async () => {
    const id = tailored();
    move(id, "applied");
    updateProfile(you, (resume) => ({ ...resume, work: [] }));
    const sent = await everywhere(id);
    const file = JSON.stringify(exportAll(you).data);
    eraseEverything(you.db);
    expect(await post(file)).toEqual({ ok: true });
    expect(await everywhere(id)).toEqual(sent);

    replaceProfile(you, profile());
    expect(
      await post(JSON.stringify({ ...JSON.parse(file), applications: [], changes: [] }))
    ).toEqual({ ok: true });
    expect(undoFromSettings(you.db, readReplaced(you.db)?.exportedAt as string)).toEqual({
      ok: true,
    });
    expect(await everywhere(id)).toEqual(sent);
  });

  it("is refused when the export holds something else in its place", async () => {
    const id = tailored();
    move(id, "applied");
    const data = JSON.parse(JSON.stringify(exportAll(you).data));
    data.applications[0].sent.resume.photo = "x";
    expect(await post(JSON.stringify(data))).toMatchObject({ ok: false });
  });
});
