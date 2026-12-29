import { EMPTY_RESUME, type ResumeSchema } from "@tailory/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  createApplication,
  type DataContext,
  getApplication,
  listChanges,
  replaceProfile,
  updateApplication,
  updateProfile,
} from "./data";
import {
  createApplicationFromForm,
  editApplication,
  getBoardView,
  getCard,
  listApplicationRows,
} from "./pages";
import { takeBackChange } from "./review";
import { freshDatabase } from "./testing/database";

const profile = (): ResumeSchema => ({
  ...structuredClone(EMPTY_RESUME),
  basics: {
    ...structuredClone(EMPTY_RESUME).basics,
    name: "Ada Lovelace",
    label: "Engineer",
    summary: "Builds engines.",
  },
  work: [
    {
      id: "",
      name: "Acme",
      position: "Engineer",
      startDate: "2020",
      highlights: [
        { id: "", text: "Shipped the analytical engine" },
        { id: "", text: "Wrote the first program" },
      ],
    },
  ],
  skills: [{ id: "", name: "Mathematics", keywords: ["Analysis"] }],
});

describe("the Applications screens' server side", () => {
  let ada: DataContext;
  let bullets: { id: string; text: string }[];
  let workId: string;

  afterEach(() => {
    vi.useRealTimers();
  });

  beforeEach(() => {
    const db = freshDatabase();
    ada = { db, actor: { kind: "user" } };
    const saved = replaceProfile(ada, profile());
    const work = saved.resume.work?.[0];
    workId = work?.id ?? "";
    bullets = work?.highlights ?? [];
  });

  const make = async (company: string, role: string) =>
    createApplication(ada, { company, role }).id;

  describe("the list", () => {
    it("hides archived applications unless asked, and searches company and role", async () => {
      const stripe = await make("Stripe", "Backend engineer");
      await make("Linear", "Product engineer");
      const old = await make("Initech", "Backend engineer");
      updateApplication(ada, old, { archived: true });

      const names = (rows: { company: string }[]) => rows.map((row) => row.company).sort();
      expect(names(listApplicationRows(ada))).toEqual(["Linear", "Stripe"]);
      expect(names(listApplicationRows(ada, { showArchived: true }))).toEqual([
        "Initech",
        "Linear",
        "Stripe",
      ]);
      expect(names(listApplicationRows(ada, { search: "backend" }))).toEqual(["Stripe"]);
      expect(names(listApplicationRows(ada, { search: "BACKEND", showArchived: true }))).toEqual([
        "Initech",
        "Stripe",
      ]);
      expect(names(listApplicationRows(ada, { search: "lin" }))).toEqual(["Linear"]);

      const [row] = listApplicationRows(ada, { search: "stripe" });
      expect(row).toEqual({
        id: stripe,
        company: "Stripe",
        role: "Backend engineer",
        status: "drafting",
        outcome: null,
        offer: false,
        archived: false,
        postingUrl: null,
        appliedAt: null,
        nextStep: null,
        closedAt: null,
        statusChangedAt: expect.any(String),
        updatedAt: expect.any(String),
        waiting: null,
        print: expect.any(String),
      });
    });
  });

  describe("the board", () => {
    it("has every application, archived too, most recently moved first", async () => {
      const first = await make("Stripe", "Engineer");
      const second = await make("Linear", "Engineer");
      const third = await make("Initech", "Engineer");
      updateApplication(ada, third, { archived: true });
      updateApplication(ada, first, { status: "applied" });
      const { rows } = getBoardView(ada);
      expect(rows.map((row) => row.id)).toEqual([first, third, second]);
      expect(rows.find((row) => row.id === third)?.archived).toBe(true);
    });

    it("says that changes to the profile wait while it has no applications", async () => {
      expect(getBoardView(ada).profileWaits).toBe(false);
      const agent: DataContext = { ...ada, actor: { kind: "agent", client: "Claude" } };
      updateProfile(agent, (current) => ({ ...current, work: [] }));
      expect(getBoardView(ada).profileWaits).toBe(true);
    });

    it("says whose changes wait, and since when, while the page has some to review", async () => {
      const id = await make("Stripe", "Engineer");
      const waiting = () => getBoardView(ada).rows[0]?.waiting;
      const as = (client: string): DataContext => ({ ...ada, actor: { kind: "agent", client } });
      updateApplication(as("Claude"), id, { notes: "One" });
      updateApplication(as("Codex"), id, { pageTarget: 1 });
      const [latest] = listChanges(ada, { kind: "application", id }, { limit: 1 });
      expect(waiting()).toEqual({ who: ["Claude", "Codex"], at: latest?.createdAt });

      // The person's own edits answer them, one by one.
      editApplication(ada, id, { type: "details", notes: "Mine", seen: { notes: ["One"] } });
      expect(waiting()?.who).toEqual(["Codex"]);
      const last = editApplication(ada, id, { type: "fit", pageTarget: 2 });
      expect(last).toMatchObject({ ok: true, value: { waiting: null } });
      expect(waiting()).toBeNull();

      // Leaving out a line the profile no longer has shows nothing on the page.
      updateApplication(as("Claude"), id, { excluded: [bullets[0]?.id ?? ""] });
      expect(waiting()?.who).toEqual(["Claude"]);
      updateProfile(ada, (resume) => ({ ...resume, work: [] }));
      expect(waiting()).toBeNull();
    });

    it("moves a card, says which change to undo, and the undo puts it back", async () => {
      const id = await make("Stripe", "Engineer");
      const before = getApplication(ada, id);
      vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 1000 });
      const moved = editApplication(ada, id, {
        type: "status",
        status: "closed",
        outcome: "rejected",
      });
      if (!moved.ok) throw new Error(moved.error);
      expect(moved.value.statusChangedAt).not.toBe(before.statusChangedAt);
      expect(getApplication(ada, id)).toMatchObject({
        status: "closed",
        outcome: "rejected",
      });

      const changeId = moved.value.changeId ?? "";
      expect(takeBackChange(ada, changeId)).toEqual({
        ok: true,
        value: undefined,
      });
      expect(getApplication(ada, id)).toMatchObject({
        status: "drafting",
        outcome: null,
        statusChangedAt: before.statusChangedAt,
      });

      // Closing without saying how it ended is refused.
      expect(editApplication(ada, id, { type: "status", status: "closed" })).toMatchObject({
        ok: false,
      });
      // A move that changes nothing logs nothing.
      const same = editApplication(ada, id, { type: "status", status: "drafting" });
      expect(same).toMatchObject({ ok: true, value: { changeId: null } });
    });

    it("prints a card's resume, and says how it falls on its pages", async () => {
      const id = await make("Stripe", "Engineer");
      const card = await getCard(ada, id);
      expect(card?.page.message).toBe("1 page");
      expect(card?.print).toBe(getBoardView(ada).rows[0]?.print);
      expect(Buffer.from(card?.pdf ?? "", "base64").toString("latin1")).toMatch(/^%PDF-/);

      updateApplication(ada, id, { pageTarget: 1 });
      expect((await getCard(ada, id))?.page.message).toBe("1 page, fits");
      expect(await getCard(ada, "someone-elses")).toBeNull();
      replaceProfile(ada, structuredClone(EMPTY_RESUME));
      expect(await getCard(ada, id)).toBeNull();
    });

    it("has a card print again only when its resume changed", async () => {
      const [line, other] = bullets.map(({ id }) => id);
      const full = await make("Stripe", "Engineer");
      const without = await make("Linear", "Engineer");
      updateApplication(ada, without, { excluded: [line ?? ""] });
      const prints = () =>
        Object.fromEntries(getBoardView(ada).rows.map((row) => [row.id, row.print]));
      const before = prints();

      updateApplication(ada, full, { notes: "Call on Monday", archived: true });
      expect(prints()).toEqual(before);
      const reword = (id: string | undefined, text: string) =>
        updateProfile(ada, (resume) => {
          for (const entry of resume.work?.[0]?.highlights ?? [])
            if (entry.id === id) entry.text = text;
          return resume;
        });
      reword(line, "Only one of them prints this");
      expect(prints()).toEqual({
        ...before,
        [full]: expect.not.stringMatching(before[full] ?? ""),
      });
      reword(other, "Both print this");
      expect(prints()[without]).not.toBe(before[without]);
    });
  });

  describe("edits", () => {
    it("creates an application from the form, and checks it", () => {
      const bad = createApplicationFromForm(ada, { company: " ", role: "Engineer" });
      expect(bad).toEqual({ ok: false, error: "Enter the company.", field: "company" });
      const badUrl = createApplicationFromForm(ada, {
        company: "Stripe",
        role: "Engineer",
        postingUrl: "javascript:alert(1)",
      });
      expect(badUrl).toMatchObject({ ok: false, field: "postingUrl" });

      const made = createApplicationFromForm(ada, {
        company: "Stripe",
        role: "Engineer",
        postingUrl: "https://stripe.com/jobs/1",
        jobDescription: "  Build payments.  ",
      });
      if (!made.ok) throw new Error(made.error);
      expect(getApplication(ada, made.value.id)).toMatchObject({
        company: "Stripe",
        postingUrl: "https://stripe.com/jobs/1",
        jobDescription: "Build payments.",
        status: "drafting",
      });
    });

    it("leaves items out and puts them back, saving each with a summary", async () => {
      const id = await make("Stripe", "Engineer");
      const bullet = bullets[0]?.id ?? "";
      expect(
        editApplication(ada, id, { type: "include", itemId: bullet, included: false })
      ).toMatchObject({ ok: true, value: { changeId: expect.any(String) } });
      expect(getApplication(ada, id).excluded).toEqual([bullet]);

      expect(listChanges(ada)[0]?.summary).toBe("Left out “Shipped the analytical engine”");

      editApplication(ada, id, { type: "include", itemId: workId, included: false });
      editApplication(ada, id, { type: "include", itemId: bullet, included: true });
      expect(getApplication(ada, id).excluded).toEqual([workId]);
      expect(listChanges(ada, { kind: "application", id })[0]?.summary).toBe(
        "Put back “Shipped the analytical engine”"
      );
    });

    it("rewords a line, and goes back to the profile when its words are typed back", async () => {
      const id = await make("Stripe", "Engineer");
      const reword = (text: string) =>
        editApplication(ada, id, {
          type: "reword",
          itemId: bullets[1]?.id ?? "",
          field: "text",
          text,
          seen: ["Wrote the first program", "Wrote the first published algorithm"],
        });
      reword("Wrote the first published algorithm");
      expect(getApplication(ada, id).rewordings).toMatchObject([
        { text: "Wrote the first published algorithm", baseText: "Wrote the first program" },
      ]);
      reword("Wrote the first program ");
      expect(getApplication(ada, id).rewordings).toEqual([]);
    });

    it("moves a section, and sets the template and page target", async () => {
      const id = await make("Stripe", "Engineer");
      // An agent moved another section since the page was loaded.
      const { sectionOrder } = getApplication(ada, id);
      const rest = sectionOrder.filter((key) => key !== "education");
      updateApplication(ada, id, { sectionOrder: ["education", ...rest] });
      // The page sends an edit again when it got no answer.
      for (let times = 0; times < 2; times++) {
        editApplication(ada, id, { type: "move-section", section: "skills", above: "work" });
      }
      const printed = getApplication(ada, id).sectionOrder.filter((key) =>
        ["education", "summary", "skills", "work"].includes(key)
      );
      expect(printed).toEqual(["education", "summary", "skills", "work"]);
      expect(listChanges(ada)[0]?.summary).toBe("Moved Skills up");

      editApplication(ada, id, { type: "template", templateId: "minimal" });
      editApplication(ada, id, { type: "fit", pageTarget: 1, autoFit: false });
      const after = getApplication(ada, id);
      expect(after).toMatchObject({ templateId: "minimal", pageTarget: 1, autoFit: false });
      const summaries = listChanges(ada, { kind: "application", id }).map(
        (change) => change.summary
      );
      expect(summaries.slice(0, 2)).toEqual([
        "Set the page target to 1 page; Turned tightening off",
        "Switched to the Minimal template",
      ]);

      expect(editApplication(ada, id, { type: "template", templateId: "fancy" })).toEqual({
        ok: false,
        error: "That change isn't valid.",
        field: "templateId",
      });
    });

    it("asks before it writes over text the page hasn't shown", async () => {
      const id = await make("Stripe", "Engineer");
      const agent: DataContext = { ...ada, actor: { kind: "agent", client: "Claude Code" } };
      updateApplication(agent, id, { notes: "Sam: 555 0100", jobDescription: "All of it" });
      const save = (seen: string[]) =>
        editApplication(ada, id, { type: "details", notes: "Call Maria", seen: { notes: seen } });
      expect(save([""])).toMatchObject({
        ok: false,
        conflict: {
          who: "Claude Code",
          clashes: [{ name: "the notes", yours: "Call Maria", theirs: "Sam: 555 0100" }],
        },
      });
      expect(getApplication(ada, id).notes).toBe("Sam: 555 0100");
      expect(save(["", "Sam: 555 0100"])).toMatchObject({ ok: true });
      expect(getApplication(ada, id)).toMatchObject({
        notes: "Call Maria",
        jobDescription: "All of it",
      });

      const itemId = bullets[1]?.id ?? "";
      const reword = (text: string, seen: string[]) =>
        editApplication(ada, id, { type: "reword", itemId, field: "text", text, seen });
      const theirs = { itemId, field: "text", text: "Theirs", baseText: "Wrote the first program" };
      updateApplication(agent, id, { rewordings: [theirs] });
      expect(reword("Mine", ["Wrote the first program"])).toMatchObject({
        conflict: { clashes: [{ name: "this bullet", yours: "Mine", theirs: "Theirs" }] },
      });
      expect(getApplication(ada, id).rewordings).toMatchObject([{ text: "Theirs" }]);
      expect(reword("Mine", ["Theirs"])).toMatchObject({ ok: true });

      // Text they cleared, and a line they put back to the profile's words, are changes too.
      updateApplication(agent, id, { notes: "", rewordings: [] });
      expect(save(["Call Maria soon"])).toMatchObject({
        conflict: { clashes: [{ yours: "Call Maria", theirs: "" }] },
      });
      expect(reword("Mine again", ["Mine"])).toMatchObject({
        conflict: {
          who: "Claude Code",
          clashes: [{ yours: "Mine again", theirs: "Wrote the first program" }],
        },
      });
      expect(getApplication(ada, id)).toMatchObject({ notes: "", rewordings: [] });
    });

    it("says who wrote the other version, whatever was changed since", async () => {
      const id = await make("Stripe", "Engineer");
      const agent = (client: string): DataContext => ({ ...ada, actor: { kind: "agent", client } });
      const save = (fields: Record<string, string>) =>
        editApplication(ada, id, {
          type: "details",
          ...fields,
          seen: Object.fromEntries(Object.keys(fields).map((field) => [field, ["As it was"]])),
        });
      updateApplication(agent("Claude Code"), id, { notes: "Theirs" });
      updateApplication(agent("Codex"), id, { jobDescription: "Theirs" });
      updateApplication(ada, id, { archived: true });
      const whoChanged = (fields: Record<string, string>) => {
        const result = save(fields);
        return !result.ok && result.conflict?.who;
      };
      expect(whoChanged({ notes: "Mine" })).toBe("Claude Code");
      expect(whoChanged({ jobDescription: "Mine" })).toBe("Codex");
      expect(whoChanged({ notes: "Mine", jobDescription: "Mine" })).toBeNull();

      // A line without wording of its own prints the profile's.
      const line = { itemId: bullets[1]?.id ?? "", field: "text" };
      updateProfile(agent("Codex"), (resume) => {
        const [, second] = resume.work?.[0]?.highlights ?? [];
        if (second) second.text = "Theirs";
        return resume;
      });
      updateApplication(agent("Claude Code"), id, { pageTarget: 1 });
      expect(
        editApplication(ada, id, { type: "reword", ...line, text: "Mine", seen: ["As it was"] })
      ).toMatchObject({ conflict: { who: "Codex" } });
    });

    it("says why it doesn't take an edit", async () => {
      const id = await make("Stripe", "Engineer");
      const wording = { type: "reword", field: "text", text: "Mine", seen: [] };
      for (const itemId of ["gone", `${workId}:keywords`]) {
        expect(editApplication(ada, id, { ...wording, itemId })).toEqual({
          ok: false,
          error: "That bullet isn't in your profile any more.",
        });
      }
      const notes = "x".repeat(20_001);
      expect(editApplication(ada, id, { type: "details", notes, seen: {} })).toEqual({
        ok: false,
        error: "Notes can be up to 20,000 characters.",
        field: "notes",
      });
      expect(editApplication(ada, "gone", { type: "archive", archived: true })).toEqual({
        ok: false,
        error: "This application no longer exists.",
      });
    });

    it("changes status, notes and archive", async () => {
      const id = await make("Stripe", "Engineer");
      editApplication(ada, id, { type: "status", status: "applied" });
      editApplication(ada, id, {
        type: "details",
        notes: "Recruiter: Sam",
        postingUrl: "",
        seen: { notes: [""], postingUrl: [""] },
      });
      editApplication(ada, id, { type: "archive", archived: true });
      expect(getApplication(ada, id)).toMatchObject({
        status: "applied",
        notes: "Recruiter: Sam",
        archived: true,
        appliedAt: expect.any(String),
      });
    });

    it("closes with an outcome, flags an offer, and refuses to close without one", async () => {
      const id = await make("Stripe", "Engineer");
      editApplication(ada, id, { type: "status", status: "interviewing" });
      editApplication(ada, id, { type: "status", offer: true });
      expect(getApplication(ada, id)).toMatchObject({ status: "interviewing", offer: true });

      const refused = editApplication(ada, id, { type: "status", status: "closed" });
      expect(refused).toEqual({ ok: false, error: expect.stringContaining("outcome") });

      editApplication(ada, id, { type: "status", status: "closed", outcome: "accepted" });
      expect(getApplication(ada, id)).toMatchObject({
        status: "closed",
        outcome: "accepted",
        offer: false,
        closedAt: expect.any(String),
      });
      expect(listChanges(ada, { kind: "application", id })[0]?.summary).toBe(
        "Moved Stripe, Engineer to closed (accepted)"
      );
    });

    describe("the dates", () => {
      const sent = async (move: Record<string, string> = { status: "applied" }) => {
        const id = await make("Stripe", "Engineer");
        editApplication(ada, id, { type: "status", ...move });
        const { appliedAt, closedAt } = getApplication(ada, id);
        return { id, seen: { appliedAt: [day(appliedAt)], closedAt: [day(closedAt)] } };
      };
      const day = (date: string | null) => date?.slice(0, 10) ?? "";
      const CLOSED = { status: "closed", outcome: "rejected" };

      beforeEach(() => {
        vi.useFakeTimers({ now: new Date("2026-12-15T12:00:00.000Z"), toFake: ["Date"] });
      });

      it("are kept as the day given, one at a time or both, and Undo puts them back", async () => {
        const { id, seen } = await sent(CLOSED);
        const edit = { type: "details", appliedAt: "2026-11-02", closedAt: "2026-12-01", seen };
        const saved = editApplication(ada, id, edit);
        const dates = {
          appliedAt: "2026-11-02T00:00:00.000Z",
          closedAt: "2026-12-01T00:00:00.000Z",
        };
        expect(saved).toMatchObject({ ok: true, value: dates });
        expect(getApplication(ada, id)).toMatchObject(dates);
        if (!saved.ok || !saved.value.changeId) throw new Error("Nothing was logged");
        expect(takeBackChange(ada, saved.value.changeId)).toMatchObject({ ok: true });
        expect(getApplication(ada, id).appliedAt).toBe("2026-12-15T00:00:00.000Z");
      });

      it.each([
        [
          "closing before applying",
          CLOSED,
          { closedAt: "2026-12-14" },
          "closedAt",
          "The closed date, 14 Dec 2026, is before the applied date, 15 Dec 2026.",
        ],
        [
          "applying after closing",
          CLOSED,
          { appliedAt: "2026-12-16", today: "2026-12-16" },
          "appliedAt",
          "The closed date, 15 Dec 2026, is before the applied date, 16 Dec 2026.",
        ],
        [
          "a day to come",
          { status: "applied" },
          { appliedAt: "2026-12-16" },
          "appliedAt",
          "The applied date, 16 Dec 2026, is in the future.",
        ],
        [
          "an applied date while drafting",
          { status: "drafting" },
          { appliedAt: "2026-12-01" },
          "appliedAt",
          "An application has no applied date while drafting.",
        ],
        [
          "a closed date on an open one",
          { status: "applied" },
          { closedAt: "2026-12-15" },
          "closedAt",
          "Only a closed application has a closed date.",
        ],
        [
          "no date at all",
          { status: "applied" },
          { appliedAt: "2026-02-30" },
          "appliedAt",
          "Enter a date.",
        ],
      ] as const)("refuse %s, by the field", async (_name, move, edit, field, reason) => {
        const { id, seen } = await sent(move);
        const before = getApplication(ada, id);
        expect(editApplication(ada, id, { type: "details", ...edit, seen })).toEqual({
          ok: false,
          field,
          error: expect.stringContaining(reason),
        });
        expect(getApplication(ada, id)).toEqual(before);
      });

      it("are of the person's day, a day off this computer's at most", async () => {
        const ahead = await sent({ status: "applied", today: "2026-12-16" });
        expect(getApplication(ada, ahead.id).appliedAt).toBe("2026-12-16T00:00:00.000Z");
        const wrong = await sent({ status: "applied", today: "2027-12-16" });
        expect(getApplication(ada, wrong.id).appliedAt).toBe("2026-12-15T00:00:00.000Z");
      });

      it("have an applied date no later than the closed one given with the move", async () => {
        const id = await make("Stripe", "Engineer");
        updateApplication(ada, id, {
          status: "closed",
          outcome: "rejected",
          closedAt: "2026-11-20",
        });
        expect(getApplication(ada, id)).toMatchObject({
          appliedAt: "2026-11-20T00:00:00.000Z",
          closedAt: "2026-11-20T00:00:00.000Z",
        });
      });

      it("stay cleared, through every move but the one that sets them", async () => {
        const { id, seen } = await sent();
        editApplication(ada, id, { type: "details", appliedAt: "", seen });
        editApplication(ada, id, { type: "status", status: "interviewing" });
        editApplication(ada, id, { type: "status", ...CLOSED });
        expect(getApplication(ada, id)).toMatchObject({
          appliedAt: null,
          closedAt: "2026-12-15T00:00:00.000Z",
        });
        editApplication(ada, id, { type: "status", status: "drafting" });
        editApplication(ada, id, { type: "status", status: "applied" });
        expect(getApplication(ada, id).appliedAt).toBe("2026-12-15T00:00:00.000Z");
      });

      it("ask which to keep when someone else set one meanwhile", async () => {
        const { id, seen } = await sent();
        const agent: DataContext = { ...ada, actor: { kind: "agent", client: "Claude Code" } };
        updateApplication(agent, id, { appliedAt: "2026-12-01" });
        const edit = { type: "details", appliedAt: "2026-12-03" };
        expect(editApplication(ada, id, { ...edit, seen })).toMatchObject({
          ok: false,
          conflict: {
            who: "Claude Code",
            clashes: [
              {
                name: "the applied date",
                field: "appliedAt",
                yours: "3 Dec 2026",
                theirs: "1 Dec 2026",
                now: "2026-12-01",
              },
            ],
          },
        });
        expect(day(getApplication(ada, id).appliedAt)).toBe("2026-12-01");
        const both = { appliedAt: [...seen.appliedAt, "2026-12-01"] };
        expect(editApplication(ada, id, { ...edit, seen: both })).toMatchObject({ ok: true });
        expect(day(getApplication(ada, id).appliedAt)).toBe("2026-12-03");
      });
    });

    it("leaves a contact detail out by its key", async () => {
      const id = await make("Stripe", "Engineer");
      editApplication(ada, id, { type: "include", itemId: "contact:email", included: false });
      expect(getApplication(ada, id).excluded).toEqual(["contact:email"]);
    });
  });

  it("undoes a change past later ones, and refuses when it was changed again", async () => {
    const id = await make("Stripe", "Engineer");
    const edit = (input: unknown) => {
      const done = editApplication(ada, id, input);
      return (done.ok && done.value.changeId) || "";
    };
    const leftOut = edit({ type: "include", itemId: bullets[0]?.id, included: false });
    edit({ type: "archive", archived: true });
    expect(takeBackChange(ada, leftOut).ok).toBe(true);
    expect(getApplication(ada, id)).toMatchObject({ archived: true, excluded: [] });

    const template = edit({ type: "template", templateId: "minimal" });
    const applied = edit({ type: "status", status: "applied" });
    expect(takeBackChange(ada, template)).toEqual({
      ok: false,
      error: "This resume was sent, so it stays as it is. Move it back to Drafting to change it.",
    });
    edit({ type: "status", status: "interviewing" });
    expect(takeBackChange(ada, applied)).toEqual({
      ok: false,
      error: "It was changed again since.",
    });
    expect(getApplication(ada, id).status).toBe("interviewing");
  });
});
