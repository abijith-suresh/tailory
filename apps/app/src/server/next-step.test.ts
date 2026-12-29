import { EMPTY_RESUME, type ResumeSchema } from "@tailory/core";
import { beforeEach, describe, expect, it } from "vitest";

import { stepVersion } from "../lib/applications";
import { getApplicationPage } from "./application-page";
import {
  createApplication,
  type DataContext,
  getApplication,
  listChanges,
  replaceProfile,
  updateApplication,
} from "./data";
import { editApplication, getBoardView } from "./pages";
import { answerReview, reviewApplication, takeBackChange } from "./review";
import { freshDatabase } from "./testing/database";

// The next step of an application: a text and a day, one thing to whoever writes it and to review.

const profile: ResumeSchema = {
  ...structuredClone(EMPTY_RESUME),
  basics: { ...structuredClone(EMPTY_RESUME).basics, name: "Ada Lovelace" },
};
const INTERVIEW = { text: "Interview", at: "2027-01-06T00:00:00.000Z" };

let you: DataContext;
let claude: DataContext;
let codex: DataContext;
let id: string;

beforeEach(() => {
  you = { db: freshDatabase(), actor: { kind: "user" } };
  claude = { ...you, actor: { kind: "agent", client: "Claude" } };
  codex = { ...you, actor: { kind: "agent", client: "Codex" } };
  replaceProfile(you, profile);
  id = createApplication(you, { company: "Stripe", role: "Engineer" }).id;
  updateApplication(you, id, { status: "interviewing" });
});

const step = () => getApplication(you, id).nextStep;
const standing = () => {
  const { status, outcome, nextStep } = getApplication(you, id);
  return { status, outcome, nextStep };
};
const latest = () => listChanges(you)[0]?.summary;
const waiting = () => reviewApplication(you, id);
const answer = (verdict: "keep" | "undo", items = waiting()) =>
  answerReview(you, verdict, { target: { kind: "application", id }, items });

/** Sets the step as the page does, having seen the one there is. */
const set = (nextStep: string, nextStepAt = "", seen = [stepVersion(step())]) =>
  editApplication(you, id, { type: "next-step", nextStep, nextStepAt, seen });
const undoOf = (saved: ReturnType<typeof set>) => {
  if (!saved.ok || !saved.value.changeId) throw new Error("Nothing was logged");
  return takeBackChange(you, saved.value.changeId);
};
const CLOSE = { type: "status", status: "closed", outcome: "rejected" };

describe("on the page", () => {
  it("is set, changed and cleared, each with an undo", async () => {
    const first = set(" Interview ", "2027-01-06");
    expect(first).toMatchObject({ ok: true, value: { nextStep: INTERVIEW } });
    expect(step()).toEqual(INTERVIEW);
    expect(latest()).toBe("Set the next step of Stripe, Engineer");
    expect(getBoardView(you).rows[0]).toMatchObject({ nextStep: INTERVIEW });
    expect((await getApplicationPage(you, id))?.application.nextStep).toEqual(INTERVIEW);

    const second = set("Second interview", "2027-01-12");
    expect(latest()).toBe("Changed the next step of Stripe, Engineer");
    expect(undoOf(second)).toMatchObject({ ok: true });
    expect(step()).toEqual(INTERVIEW);

    const cleared = set("");
    expect(step()).toBeNull();
    expect(latest()).toBe("Cleared the next step of Stripe, Engineer");
    expect(undoOf(cleared)).toMatchObject({ ok: true });
    expect(step()).toEqual(INTERVIEW);
    expect(undoOf(first)).toMatchObject({ ok: true });
    expect(step()).toBeNull();
  });

  it("can have no day, and any day, passed or to come", () => {
    set("Wait for an answer");
    expect(step()).toEqual({ text: "Wait for an answer", at: null });
    for (const day of ["2019-02-28", "2199-12-31"]) {
      expect(set("Interview", day)).toMatchObject({ ok: true });
      expect(step()?.at).toBe(`${day}T00:00:00.000Z`);
    }
  });

  it("is the day given, a day either side of the server's and beyond", () => {
    // Nothing is measured against the clock here: the browser's day can be another.
    const here = Date.now();
    for (const days of [-2, -1, 0, 1, 2]) {
      const day = new Date(here + days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      set("Interview", day);
      expect(step()?.at).toBe(`${day}T00:00:00.000Z`);
    }
  });

  it("is refused by the field that is missing or wrong", () => {
    const reasons = (saved: ReturnType<typeof set>) => {
      const { error, field } = saved as { error?: string; field?: string };
      return { error, field };
    };
    expect(reasons(set(" ", "2027-01-06"))).toEqual({
      field: "nextStep",
      error: "Say what the next step on 6 Jan 2027 is. A day needs a text.",
    });
    expect(reasons(set("Interview", "2027-02-30"))).toEqual({
      field: "nextStepAt",
      error: "Enter a date.",
    });
    expect(reasons(set("x".repeat(121)))).toEqual({
      field: "nextStep",
      error: "The next step can be up to 120 characters.",
    });
    editApplication(you, id, CLOSE);
    expect(reasons(set("Interview", "2027-01-06"))).toEqual({
      field: "nextStep",
      error: "A closed application has no next step. Set its status too, or leave it out.",
    });
    expect(step()).toBeNull();
  });

  it("asks which to keep, as one thing, when an agent changed it meanwhile", () => {
    set("Interview", "2027-01-06");
    const seen = [stepVersion(INTERVIEW)];
    updateApplication(claude, id, { nextStep: "Call Sam", nextStepAt: "2027-01-05" });
    expect(set("Interview", "2027-01-08", seen)).toMatchObject({
      ok: false,
      conflict: {
        who: "Claude",
        clashes: [
          {
            name: "the next step",
            yours: "Interview, 8 Jan 2027",
            theirs: "Call Sam, 5 Jan 2027",
            now: "2027-01-05 Call Sam",
          },
        ],
      },
    });
    expect(step()?.text).toBe("Call Sam");
    // The same goes for clearing it.
    expect(set("", "", seen)).toMatchObject({
      ok: false,
      conflict: { clashes: [{ yours: "", theirs: "Call Sam, 5 Jan 2027" }] },
    });
    expect(set("Interview", "2027-01-08", [...seen, "2027-01-05 Call Sam"])).toMatchObject({
      ok: true,
    });
    expect(step()?.at).toBe("2027-01-08T00:00:00.000Z");
    // The person wrote over the agent's, so nothing of it waits.
    expect(waiting()).toEqual([]);
  });
});

describe("from an agent", () => {
  it("is one change that says what it was and is, kept or undone as one", () => {
    set("Interview", "2027-01-06");
    updateApplication(claude, id, { nextStep: "Second interview", nextStepAt: "2027-01-12" });
    expect(waiting()).toMatchObject([
      {
        path: ["nextStep"],
        who: ["Claude"],
        title: "changed the next step",
        part: "the next step",
        label: "next step: Second interview, 12 Jan 2027, was Interview, 6 Jan 2027",
        before: "Interview, 6 Jan 2027",
        after: "Second interview, 12 Jan 2027",
      },
    ]);
    answer("undo");
    expect(step()).toEqual(INTERVIEW);

    updateApplication(claude, id, { nextStepAt: "2027-01-12" });
    answer("keep");
    expect(step()).toEqual({ text: "Interview", at: "2027-01-12T00:00:00.000Z" });
    expect(waiting()).toEqual([]);

    updateApplication(claude, id, { nextStep: "" });
    expect(waiting()).toMatchObject([{ title: "cleared the next step", after: "" }]);
    answer("undo");
    expect(step()?.at).toBe("2027-01-12T00:00:00.000Z");
  });

  it("starts a new step with a text, moves the one there is with a day alone", () => {
    updateApplication(claude, id, { nextStep: "Interview", nextStepAt: "2027-01-06" });
    expect(waiting()).toMatchObject([{ title: "set the next step", before: "" }]);
    updateApplication(claude, id, { nextStepAt: "2027-01-08" });
    expect(step()).toEqual({ text: "Interview", at: "2027-01-08T00:00:00.000Z" });
    updateApplication(claude, id, { nextStep: "Send the\n task" });
    expect(step()).toEqual({ text: "Send the task", at: null });
    updateApplication(claude, id, { nextStepAt: "2027-01-08" });
    updateApplication(claude, id, { nextStepAt: null });
    expect(step()).toEqual({ text: "Send the task", at: null });
  });

  it("waits apart from the status and the notes", () => {
    updateApplication(claude, id, { status: "applied", notes: "Sam", nextStep: "Interview" });
    const [item] = waiting().filter(({ key }) => key === "nextStep");
    expect(waiting()).toHaveLength(3);
    if (!item) throw new Error("The step doesn't wait");
    answer("undo", [item]);
    expect(standing()).toEqual({ status: "applied", outcome: null, nextStep: null });
    expect(waiting()).toHaveLength(2);
  });
});

describe("closing", () => {
  const CLOSED = { status: "closed", outcome: "rejected" } as const;
  const OPEN = { status: "interviewing", outcome: null, nextStep: INTERVIEW };

  it("clears it in the same change, and undoing that brings it back", () => {
    set("Interview", "2027-01-06");
    const closed = editApplication(you, id, CLOSE);
    expect(closed).toMatchObject({ ok: true, value: { nextStep: null } });
    expect(latest()).toBe("Moved Stripe, Engineer to closed (rejected)");
    expect(undoOf(closed)).toMatchObject({ ok: true });
    expect(standing()).toEqual(OPEN);
    // Opening it again is no undo.
    editApplication(you, id, CLOSE);
    editApplication(you, id, { type: "status", status: "interviewing" });
    expect(step()).toBeNull();
  });

  it("doesn't bring it back to an application that is closed another way since", () => {
    set("Interview", "2027-01-06");
    const closed = editApplication(you, id, CLOSE);
    editApplication(you, id, { type: "status", outcome: "withdrawn" });
    expect(undoOf(closed)).toEqual({ ok: false, error: "It was changed again since." });
    expect(standing()).toEqual({ status: "closed", outcome: "withdrawn", nextStep: null });
  });

  it("is one change to review with the step in it, when an agent does it", () => {
    set("Interview", "2027-01-06");
    updateApplication(codex, id, { nextStep: "Call", nextStepAt: null });
    updateApplication(claude, id, CLOSED);
    expect(waiting()).toMatchObject([
      {
        path: ["standing"],
        title: "moved it to Closed, rejected",
        before: expect.stringMatching(/^Interviewing · .* · next step: Interview, 6 Jan 2027$/),
        after: expect.stringMatching(/^Closed, rejected · [^:]*$/),
      },
    ]);
    const [shown] = waiting();
    answer("undo");
    expect(standing()).toEqual(OPEN);
    expect(waiting()).toEqual([]);
    expect(latest()).toBe("Undid 1 agent change");

    updateApplication(claude, id, CLOSED);
    expect(waiting()[0]?.version).not.toBe(shown?.version);
    answer("keep");
    expect(standing()).toEqual({ ...CLOSED, nextStep: null });
    expect(waiting()).toEqual([]);
  });

  it("takes a step an agent set with it when the closing is the person's", () => {
    updateApplication(claude, id, { nextStep: "Call" });
    const closed = editApplication(you, id, CLOSE);
    expect(waiting()).toEqual([]);
    undoOf(closed);
    expect(step()).toEqual({ text: "Call", at: null });
    expect(waiting()).toMatchObject([{ title: "set the next step" }]);
  });

  it("leaves nothing waiting for a step an agent cleared before the person closed", () => {
    set("Interview", "2027-01-06");
    updateApplication(claude, id, { nextStep: null });
    editApplication(you, id, CLOSE);
    expect(waiting()).toEqual([]);
    expect(step()).toBeNull();
  });

  it("undone by an agent has its new step with it, and never leaves one on a closed one", () => {
    editApplication(you, id, CLOSE);
    updateApplication(claude, id, {
      status: "interviewing",
      nextStep: "Interview",
      nextStepAt: "2027-01-06",
    });
    expect(waiting()).toMatchObject([
      { path: ["standing"], after: expect.stringContaining("next step: Interview, 6 Jan 2027") },
    ]);
    answer("undo");
    expect(standing()).toEqual({ ...CLOSED, nextStep: null });
    expect(waiting()).toEqual([]);

    updateApplication(claude, id, { status: "interviewing", nextStep: "Call" });
    answer("keep");
    expect(standing()).toEqual({
      status: "interviewing",
      outcome: null,
      nextStep: { text: "Call", at: null },
    });
    expect(waiting()).toEqual([]);
  });

  it("is refused together with a new step", () => {
    expect(() => updateApplication(claude, id, { ...CLOSED, nextStep: "Call" })).toThrow(
      "A closed application has no next step."
    );
    expect(getApplication(you, id).status).toBe("interviewing");
  });
});

it("leaves the resume that was sent and what prints alone", () => {
  const { sent } = getApplication(you, id);
  const [before] = getBoardView(you).rows;
  set("Interview", "2027-01-06");
  expect(getApplication(you, id).sent).toEqual(sent);
  expect(getBoardView(you).rows[0]?.print).toBe(before?.print);
  expect(getApplication(you, id).statusChangedAt).toBe(before?.statusChangedAt);
});
