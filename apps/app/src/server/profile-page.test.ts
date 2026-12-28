import { EMPTY_RESUME, type ResumeSchema } from "@tailory/core";
import { beforeEach, describe, expect, it } from "vitest";

import { type DataContext, getProfile, listChanges, replaceProfile, updateProfile } from "./data";
import {
  describeProfileEdit,
  type ImportResult,
  importProfile,
  loadProfile,
  MAX_PROFILE_BYTES,
  type SaveResult,
  saveProfile,
  toResumeInput,
} from "./profile-page";
import { answerReview, takeBackChange } from "./review";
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

const ok = <T extends SaveResult | ImportResult>(result: T) => {
  if (!result.ok) throw new Error(`expected ok, got ${JSON.stringify(result)}`);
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
      expect(summaries()).toEqual(["Edited the basics and experience"]);
      expect(saved.review).toEqual([]);
    });

    it("logs each save separately", () => {
      let base = loadProfile(you).resume;
      base = ok(saveProfile(you, json(base), json(resume("Ada")))).resume;
      const next = json(base);
      next.work?.[0]?.highlights?.push({ id: "new", text: "Shipped" });
      ok(saveProfile(you, json(base), next));
      expect(summaries()).toEqual(["Edited experience", "Edited the basics and experience"]);
    });

    it("writes and logs nothing when an edit changes nothing", () => {
      const base = ok(saveProfile(you, json(loadProfile(you).resume), resume("Ada")));
      ok(saveProfile(you, json(base.resume), json(base.resume)));
      expect(summaries()).toHaveLength(1);
    });

    it.each([
      // Paused on the way from "ada.dev/blog" to "ada.dev/cv".
      ["ada.dev/", "https://ada.dev"],
      // A named site's address typed into Website.
      ["github.com/ada", "https://github.com/ada"],
    ])("keeps %s as the website where a link has it too", (url, stored) => {
      const draft = resume("Ada");
      draft.basics.url = url;
      draft.basics.profiles = [{ id: "link", network: "", username: "", url: stored }];
      const saved = ok(saveProfile(you, json(loadProfile(you).resume), json(draft)));

      expect(saved.resume.basics.url).toBe(stored);
      expect(saved.resume.basics.profiles).toMatchObject([{ id: "link", url: stored }]);
    });

    /** What is stored, a page that had it before `theirs` was written, and its save of `mine`. */
    const both = (theirs: (draft: ResumeSchema) => void, mine: (draft: ResumeSchema) => void) => {
      replaceProfile(you, resume("Ada", ["Built", "Shipped"]));
      const page = json(loadProfile(you).resume);
      const next = json(page);
      mine(next);
      updateProfile(agent, (draft) => {
        theirs(draft);
        return draft;
      });
      return saveProfile(you, page, next);
    };
    const lines = (draft: ResumeSchema) => draft.work?.[0]?.highlights ?? [];

    it("saves an edit on top of someone else's to another part, down to the line", () => {
      const saved = ok(
        both(
          (draft) => {
            draft.basics.label = "Staff engineer";
            lines(draft).push({ id: "b2", text: "Hired" });
          },
          (draft) => {
            draft.basics.name = "Ada Lovelace";
            Object.assign(lines(draft)[0] ?? {}, { text: "Built it" });
          }
        )
      );
      expect(saved.merged).toBe(true);
      expect(saved.resume.basics).toMatchObject({ name: "Ada Lovelace", label: "Staff engineer" });
      expect(lines(saved.resume).map(({ text }) => text)).toEqual(["Built it", "Shipped", "Hired"]);
      expect(summaries()[0]).toBe("Edited the basics and experience");
      // What the agent changed still waits.
      expect(saved.review.map(({ label }) => label)).toEqual([
        "added the headline",
        "added: Hired",
      ]);
    });

    it("writes nothing when both changed the same field, and says what each has", () => {
      const result = both(
        (draft) => {
          draft.basics.name = "Ada, by the agent";
          draft.basics.label = "Engineer";
        },
        (draft) => {
          draft.basics.name = "Ada, by you";
        }
      );
      expect(result).toMatchObject({
        ok: false,
        reason: "conflict",
        who: "Claude Code",
        clashes: [
          {
            path: ["basics", "name"],
            name: "the name",
            yours: "Ada, by you",
            theirs: "Ada, by the agent",
          },
        ],
        latest: { resume: { basics: { name: "Ada, by the agent", label: "Engineer" } } },
      });
      expect(getProfile(you).resume.basics.name).toBe("Ada, by the agent");
    });

    it("asks about the whole entry when one side removed it and the other changed a line in it", () => {
      const remove = (draft: ResumeSchema) => {
        draft.work = [];
      };
      const reword = (draft: ResumeSchema) => {
        Object.assign(lines(draft)[0] ?? {}, { text: "Built it" });
      };
      const entry = { path: ["work", "job-1"], name: "Engineer, Acme" };
      expect(both(remove, reword)).toMatchObject({
        clashes: [{ ...entry, yours: "Engineer, Acme\n• Built it\n• Shipped", theirs: null }],
      });
      expect(both(reword, remove)).toMatchObject({
        clashes: [{ ...entry, yours: null, theirs: "Engineer, Acme\n• Built it\n• Shipped" }],
      });
    });

    it("has nothing to ask when both made the same edit", () => {
      const rename = (draft: ResumeSchema) => {
        draft.basics.name = "Ada Lovelace";
      };
      expect(both(rename, rename).ok).toBe(true);
    });

    it("saves on top of the latest profile once the page has it", () => {
      replaceProfile(agent, resume("Ada, by the agent"));
      const latest = loadProfile(you);
      expect(latest.review.map(({ who, label }) => [who, label])).toEqual([
        [["Claude Code"], "added the name"],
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

      const imported = ok(importProfile(you, json(resume("Grace", ["COBOL"])), "grace.pdf", true));
      expect(imported.resume.basics.name).toBe("Grace");
      expect(summaries()[0]).toBe("Imported grace.pdf");

      expect(takeBackChange(you, imported.changeId as string).ok).toBe(true);
      expect(getProfile(you).resume).toEqual(before.resume);
      expect(summaries()[0]).toBe("Undid: Imported grace.pdf");
    });

    it("goes into an empty profile, and not over one filled in since it was offered", () => {
      const contact = { ...resume(""), basics: { email: "ada@example.com" } };
      ok(saveProfile(you, json(loadProfile(you).resume), contact));
      const before = getProfile(you).resume;
      const grace = json(resume("Grace"));
      expect(importProfile(you, grace, "grace.pdf", false)).toEqual({ ok: false, reason: "taken" });
      expect(getProfile(you).resume).toEqual(before);
      expect(summaries()).toHaveLength(1);

      ok(importProfile(you, grace, "grace.pdf", true));
      expect(getProfile(you).resume.basics).toMatchObject({ name: "Grace" });
    });

    it("asks before it replaces a profile an agent emptied", () => {
      ok(saveProfile(you, json(loadProfile(you).resume), resume("Ada")));
      updateProfile(agent, () => structuredClone(EMPTY_RESUME));

      const grace = json(resume("Grace"));
      expect(importProfile(you, grace, "grace.pdf", false)).toEqual({ ok: false, reason: "taken" });
      expect(loadProfile(you).review).not.toEqual([]);
      ok(importProfile(you, grace, "grace.pdf", true));
      expect(loadProfile(you).review).toEqual([]);
    });

    it("leaves an agent's section order waiting, as the file says nothing of it", () => {
      ok(saveProfile(you, json(loadProfile(you).resume), resume("Ada")));
      updateProfile(agent, (current) => ({
        ...current,
        basics: { ...current.basics, label: "Mathematician" },
        sectionOrder: ["skills", "work"],
      }));
      const order = getProfile(you).resume.sectionOrder;

      const imported = ok(importProfile(you, json(resume("Grace")), "grace.pdf", true));
      expect(imported.resume.sectionOrder).toEqual(order);
      expect(imported.review).toMatchObject([
        { title: "changed the section order", who: ["Claude Code"] },
      ]);

      const items = imported.review.map(({ path, version }) => ({ path: [...path], version }));
      expect(answerReview(you, "undo", { target: { kind: "profile" }, items }).ok).toBe(true);
      expect(loadProfile(you)).toMatchObject({ resume: { basics: { name: "Grace" } }, review: [] });
      expect(getProfile(you).resume.sectionOrder).not.toEqual(order);
    });

    it("keeps file names short and on one line in the log", () => {
      importProfile(you, resume("Ada"), `cv\n${"x".repeat(200)}.pdf`, true);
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
