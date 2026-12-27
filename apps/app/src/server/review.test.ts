import { EMPTY_RESUME, type ResumeSchema } from "@tailory/core";
import { beforeEach, describe, expect, it } from "vitest";

import {
  createApplication,
  type DataContext,
  getProfile,
  replaceProfile,
  updateApplication,
  updateProfile,
} from "./data";
import { answerReview, reviewApplication, reviewProfile } from "./review";
import { freshDatabase } from "./testing/database";

const profile = (): ResumeSchema => ({
  ...structuredClone(EMPTY_RESUME),
  work: ["Acme", "Globex"].map((name) => ({
    id: "",
    name,
    position: "Engineer",
    highlights: [{ id: "", text: `Joined ${name}` }],
  })),
});

describe("what waits, in words", () => {
  let you: DataContext;
  let agent: DataContext;

  beforeEach(() => {
    const db = freshDatabase();
    you = { db, actor: { kind: "user" } };
    agent = { db, actor: { kind: "agent", client: "Claude" } };
    replaceProfile(you, profile());
  });

  it("shows nothing for a status moved there and back", () => {
    const { id } = createApplication(you, { company: "Stripe", role: "Engineer" });
    updateApplication(you, id, { status: "applied" });
    updateApplication(agent, id, { status: "interviewing" });
    expect(reviewApplication(you, id)).toMatchObject([{ title: "moved it to Interviewing" }]);
    updateApplication(agent, id, { status: "applied" });
    expect(reviewApplication(you, id)).toEqual([]);
  });

  it("shows nothing for the same wording sent again after the profile's line changed", () => {
    const { id } = createApplication(you, { company: "Stripe", role: "Engineer" });
    const line = getProfile(you).resume.work?.[0]?.highlights?.[0];
    const reword = (baseText: string) => ({
      rewordings: [{ itemId: line?.id ?? "", field: "text", text: "Led Acme", baseText }],
    });
    updateApplication(you, id, reword("Joined Acme"));
    updateApplication(agent, id, reword("Joined Acme in 2020"));
    expect(reviewApplication(you, id)).toEqual([]);
  });

  it("says what an order was and is", () => {
    updateProfile(agent, (resume) => ({ ...resume, work: resume.work?.toReversed() }));
    expect(reviewProfile(you)).toMatchObject([
      {
        title: "changed the order of work",
        before: "Engineer, Acme\nEngineer, Globex",
        after: "Engineer, Globex\nEngineer, Acme",
      },
    ]);
  });

  it("leaves nothing of an agent's entry whose line the person wrote over and then cleared", () => {
    updateProfile(agent, (resume) => ({
      ...resume,
      projects: [
        {
          id: "",
          name: "Tidepool",
          highlights: [
            { id: "", text: "Buitl it" },
            { id: "", text: "Shipped it" },
          ],
        },
      ],
    }));
    for (const text of ["Built it", ""]) {
      updateProfile(you, (resume) => {
        const [line] = resume.projects?.[0]?.highlights ?? [];
        if (line) line.text = text;
        return resume;
      });
    }
    expect(reviewProfile(you)).toMatchObject([{ title: "added Tidepool", who: ["Claude"] }]);

    const items = reviewProfile(you).map(({ path, version }) => ({ path: [...path], version }));
    expect(answerReview(you, "undo", { target: { kind: "profile" }, items })).toMatchObject({
      ok: true,
      value: { changedSince: 0, stays: [] },
    });
    expect(getProfile(you).resume.projects).toEqual([]);
    expect(reviewProfile(you)).toEqual([]);
  });

  it("doesn't name a line the person took out after an agent changed it", () => {
    updateProfile(agent, (resume) => {
      const [line] = resume.work?.[0]?.highlights ?? [];
      if (line) line.text = "Led Acme";
      resume.basics.phone = "555 0100";
      return resume;
    });
    updateProfile(you, (resume) => {
      if (resume.work?.[0]) resume.work[0].highlights = [];
      return resume;
    });
    const items = reviewProfile(you).map(({ path, version }) => ({ path: [...path], version }));
    expect(items).toHaveLength(1);
    expect(answerReview(you, "undo", { target: { kind: "profile" }, items })).toMatchObject({
      ok: true,
      value: { stays: [] },
    });
  });

  it("keeps an agent's new entry together, whole or in the parts still to review", () => {
    updateProfile(agent, (resume) => ({
      ...resume,
      projects: [
        {
          id: "",
          name: "Tidepool",
          url: "tide.example",
          highlights: [{ id: "", text: "Shipped" }],
        },
      ],
    }));
    const [added] = getProfile(you).resume.projects ?? [];
    const entry = { id: added?.id, name: "Tidepool" };
    expect(reviewProfile(you)).toMatchObject([{ title: "added Tidepool", entry }]);

    updateProfile(you, (resume) => {
      const [line] = resume.projects?.[0]?.highlights ?? [];
      if (line) line.text = "Shipped it";
      return resume;
    });
    expect(reviewProfile(you)).toMatchObject([
      { title: "added the name of Tidepool", who: ["Claude"], entry },
      { title: "added the link of Tidepool", who: ["Claude"], entry },
    ]);
  });
});
