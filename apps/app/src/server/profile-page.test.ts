import { EMPTY_RESUME, type ResumeSchema } from "@tailory/core";
import { beforeEach, describe, expect, it } from "vitest";

import { type DataContext, getProfile, listChanges, replaceProfile } from "./data";
import {
  describeProfileEdit,
  importProfile,
  loadProfile,
  MAX_PROFILE_BYTES,
  type SaveResult,
  saveProfile,
  toResumeInput,
} from "./profile-page";
import { takeBackChange } from "./review";
import { freshDatabase } from "./testing/database";

const resume = (name: string, bullets: string[] = []): ResumeSchema => ({
  ...structuredClone(EMPTY_RESUME),
  basics: { ...structuredClone(EMPTY_RESUME).basics, name },
  work: [
    {
      id: "job-1",
      name: "Acme",
      position: "Engineer",
      highlights: bullets.map((text, index) => ({ id: `b${index}`, text })),
    },
  ],
});

/** A copy as the browser sends it: plain JSON. */
const json = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

const ok = <T extends SaveResult>(result: T) => {
  if (!result.ok) throw new Error(`expected ok, got ${result.reason}: ${result.message}`);
  return result as T & { ok: true };
};

describe("the Profile page's server side", () => {
  let you: DataContext;
  let agent: DataContext;
  const summaries = () => listChanges(you).map((change) => change.summary);

  beforeEach(() => {
    const db = freshDatabase();
    you = { db, actor: { kind: "user" } };
    agent = { db, actor: { kind: "agent", client: "Claude Code" } };
  });

  describe("saving edits", () => {
    it("saves an edit and logs it as one change by you, naming what changed", () => {
      const start = loadProfile(you);
      const saved = ok(saveProfile(you, json(start.resume), json(resume("Ada", ["Built"]))));

      expect(saved.resume.basics.name).toBe("Ada");
      expect(saved.resume.work?.[0]?.highlights).toEqual([{ id: "b0", text: "Built" }]);
      expect(getProfile(you).resume).toEqual(saved.resume);
      expect(summaries()).toEqual(["Edited the basics and work"]);
      expect(saved.review).toEqual([]);
    });

    it("logs each save separately", () => {
      let base = loadProfile(you).resume;
      base = ok(saveProfile(you, json(base), json(resume("Ada")))).resume;
      const next = json(base);
      next.work?.[0]?.highlights?.push({ id: "new", text: "Shipped" });
      ok(saveProfile(you, json(base), next));
      expect(summaries()).toEqual(["Edited work", "Edited the basics and work"]);
    });

    it("writes and logs nothing when an edit changes nothing", () => {
      const base = ok(saveProfile(you, json(loadProfile(you).resume), resume("Ada")));
      ok(saveProfile(you, json(base.resume), json(base.resume)));
      expect(summaries()).toHaveLength(1);
    });

    it("refuses to overwrite a change made somewhere else since the page loaded", () => {
      const page = loadProfile(you);
      replaceProfile(agent, resume("Ada, by the agent"));

      const result = saveProfile(you, json(page.resume), json(resume("Ada, by you")));
      expect(result).toMatchObject({ ok: false, reason: "conflict" });
      expect(getProfile(you).resume.basics.name).toBe("Ada, by the agent");
    });

    it("saves on top of the latest profile once the page has it", () => {
      replaceProfile(agent, resume("Ada, by the agent"));
      const latest = loadProfile(you);
      expect(latest.review.map(({ who, label }) => [who, label])).toEqual([
        [["Claude Code"], "changed the name"],
        [["Claude Code"], "added Engineer, Acme"],
      ]);

      const saved = ok(saveProfile(you, json(latest.resume), json(resume("Ada, by you"))));
      expect(saved.resume.basics.name).toBe("Ada, by you");
      expect(saved.review.map(({ label }) => label)).toEqual(["added Engineer, Acme"]);
    });

    it("rejects what isn't a resume, or is too large", () => {
      const base = json(loadProfile(you).resume);
      expect(saveProfile(you, base, "nope")).toMatchObject({ ok: false, reason: "invalid" });
      const huge = resume("x".repeat(MAX_PROFILE_BYTES));
      expect(saveProfile(you, base, huge)).toMatchObject({ ok: false, reason: "invalid" });
      expect(listChanges(you)).toEqual([]);
    });
  });

  describe("importing", () => {
    it("replaces the profile as one logged change, which Undo reverses", () => {
      const before = ok(saveProfile(you, json(loadProfile(you).resume), resume("Ada")));

      const imported = ok(importProfile(you, json(resume("Grace", ["COBOL"])), "grace.pdf"));
      expect(imported.resume.basics.name).toBe("Grace");
      expect(summaries()[0]).toBe("Imported grace.pdf");

      expect(takeBackChange(you, imported.changeId as string).ok).toBe(true);
      expect(getProfile(you).resume).toEqual(before.resume);
      expect(summaries()[0]).toBe("Undid: Imported grace.pdf");
    });

    it("keeps file names short and on one line in the log", () => {
      importProfile(you, resume("Ada"), `cv\n${"x".repeat(200)}.pdf`);
      const summary = summaries()[0] ?? "";
      expect(summary).not.toContain("\n");
      expect(summary.length).toBeLessThanOrEqual("Imported ".length + 80);
    });
  });
});

describe("toResumeInput", () => {
  it("keeps the model's sections and drops anything else", () => {
    const input = toResumeInput({
      basics: { name: "Ada" },
      work: [],
      meta: { theme: "x" },
      skills: "not a list",
    });
    expect(Object.keys(input).sort()).toEqual(["basics", "work"]);
  });

  it("keeps the section order, which the editor can change", () => {
    const input = toResumeInput({ basics: { name: "Ada" }, sectionOrder: ["skills", "work"] });
    expect(input.sectionOrder).toEqual(["skills", "work"]);
  });
});

describe("describeProfileEdit", () => {
  it("names up to three changed sections, and counts beyond that", () => {
    const base = resume("Ada");
    expect(describeProfileEdit(base, { ...base, skills: [{ id: "s", name: "Go" }] })).toBe(
      "Edited skills"
    );
    expect(
      describeProfileEdit(base, {
        ...base,
        basics: { ...base.basics, name: "A" },
        skills: [{ id: "s", name: "Go" }],
        languages: [{ id: "l", language: "French" }],
      })
    ).toBe("Edited the basics, skills and languages");
    expect(
      describeProfileEdit(base, {
        ...base,
        basics: { ...base.basics, name: "A" },
        work: [],
        skills: [{ id: "s", name: "Go" }],
        languages: [{ id: "l", language: "French" }],
      })
    ).toBe("Edited 4 sections");
  });

  it("names a change to the section order", () => {
    const base = resume("Ada");
    expect(describeProfileEdit(base, { ...base, sectionOrder: ["skills", "work"] })).toBe(
      "Changed the section order"
    );
  });
});
