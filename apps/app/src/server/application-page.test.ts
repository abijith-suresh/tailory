import { EMPTY_RESUME, type ResumeSchema } from "@tailory/core";
import { beforeEach, describe, expect, it } from "vitest";

import { getApplicationPage, removeApplication } from "./application-page";
import {
  createApplication,
  type DataContext,
  getApplication,
  replaceProfile,
  updateApplication,
} from "./data";
import { freshDatabase } from "./testing/database";

const LINE = "Led a cross-team migration of the billing pipeline to an event-driven design";

const profile = (): ResumeSchema => ({
  ...structuredClone(EMPTY_RESUME),
  basics: {
    ...structuredClone(EMPTY_RESUME).basics,
    name: "Ada Lovelace",
    email: "ada@example.com",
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
        { id: "", text: "Ran the numbers" },
      ],
    },
    ...Array.from({ length: 6 }, (_, index) => ({
      id: "",
      name: `Company ${index + 1}`,
      position: "Engineer",
      startDate: `${2010 + index}`,
      highlights: Array.from({ length: 5 }, (_, at) => ({
        id: "",
        text: `${LINE} (${index}.${at})`,
      })),
    })),
  ],
});

describe("the Application page's server side", () => {
  let ada: DataContext;
  let agent: DataContext;
  let ids: { work: string; b1: string; b2: string; b3: string };

  beforeEach(() => {
    const db = freshDatabase();
    ada = { db, actor: { kind: "user" } };
    agent = { db, actor: { kind: "agent", client: "Claude" } };
    const saved = replaceProfile(ada, profile());
    const work = saved.resume.work?.[0];
    const [b1, b2, b3] = (work?.highlights ?? []).map((bullet) => bullet.id);
    ids = { work: work?.id as string, b1: b1 as string, b2: b2 as string, b3: b3 as string };
  });

  /** An application with the agent's two changes waiting: a reword, then a line left out. */
  const withChanges = () => {
    const { id } = createApplication(ada, { company: "Stripe", role: "Engineer" });
    updateApplication(agent, id, {
      rewordings: [
        {
          itemId: ids.b1,
          field: "text",
          text: "Shipped the engine",
          baseText: "Shipped the analytical engine",
        },
      ],
    });
    updateApplication(agent, id, { excluded: [ids.b2] });
    return id;
  };

  it("marks each line the agent changed, with where a left-out line sat", async () => {
    const id = withChanges();
    const page = await getApplicationPage(ada, id);
    expect(page?.pdf).toEqual(expect.any(String));
    expect(page?.review).toHaveLength(2);
    expect(page?.review).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          who: ["Claude"],
          label: "left out: Wrote the first program",
          before: "Wrote the first program",
          // The reworded line before it is what prints there now.
          spot: { text: "Shipped the engine", edge: "after", start: false },
        }),
        expect.objectContaining({
          label: "reworded: Shipped the engine",
          before: "Shipped the analytical engine",
          after: "Shipped the engine",
          spot: { text: "Shipped the engine", edge: "on", start: false },
        }),
      ])
    );
    expect(await getApplicationPage(ada, "missing")).toBeNull();
  });

  it("anchors a left-out first line to its entry's title, and a cut entry to the line before", async () => {
    const { id } = createApplication(ada, { company: "Stripe", role: "Engineer" });
    updateApplication(agent, id, { excluded: [ids.b1, ids.work] });
    const page = await getApplicationPage(ada, id);
    expect(page?.review.map((item) => item.spot)).toEqual([
      // Acme is the first entry: back past it to the summary, else the name.
      { text: "Ada Lovelace", edge: "after", start: true },
      { text: "Ada Lovelace", edge: "after", start: true },
    ]);
  });

  it("marks a line put back where it prints", async () => {
    const { id } = createApplication(ada, { company: "Stripe", role: "Engineer" });
    updateApplication(ada, id, { excluded: [ids.b2, ids.work] });
    updateApplication(agent, id, { excluded: [] });
    const page = await getApplicationPage(ada, id);
    expect(page?.review.map(({ label, spot }) => [label, spot])).toEqual([
      [
        "put back: Wrote the first program",
        { text: "Wrote the first program", edge: "on", start: false },
      ],
      ["put back: Engineer, Acme", { text: "Acme", edge: "on", start: true }],
    ]);
  });

  it("takes what is left out at one gap as one step, and each rewording as its own", async () => {
    const { id } = createApplication(ada, { company: "Stripe", role: "Engineer" });
    updateApplication(agent, id, {
      excluded: [ids.b2, ids.b3],
      rewordings: [
        { itemId: ids.b1, field: "text", text: "Shipped it", baseText: "Shipped the engine" },
      ],
    });
    const review = (await getApplicationPage(ada, id))?.review ?? [];
    const steps = new Map(review.map(({ label, step }) => [label, step]));
    expect(steps.size).toBe(3);
    expect(steps.get("left out: Wrote the first program")).toBe(
      steps.get("left out: Ran the numbers")
    );
    expect(new Set(steps.values()).size).toBe(2);
  });

  it("marks a moved section on its heading, and has no place for what doesn't print", async () => {
    const { id } = createApplication(ada, { company: "Stripe", role: "Engineer" });
    updateApplication(ada, id, { sectionOrder: ["skills", "work"] });
    updateApplication(agent, id, {
      sectionOrder: ["work", "skills"],
      notes: "Ask about the team.",
      status: "applied",
      pageTarget: 1,
    });
    const page = await getApplicationPage(ada, id);
    expect(page?.review.filter(({ spot }) => spot).map(({ spot }) => spot)).toEqual([
      expect.objectContaining({ text: "Experience", edge: "on" }),
    ]);
    expect(page?.review).toHaveLength(4);
  });

  it("says whether tightening would fit a resume that runs over", async () => {
    const { id } = createApplication(ada, { company: "Stripe", role: "Engineer" });
    updateApplication(ada, id, { pageTarget: 1, autoFit: false });
    const page = await getApplicationPage(ada, id);
    expect(page?.page?.fits).toBe(false);
    expect(page?.tightenFits).toEqual(expect.any(Boolean));
  });

  it("finds a skill group without a name on the page, by its skills", async () => {
    const [plain, cloud] = [
      { id: "", name: "", keywords: ["Go", "SQL"] },
      { id: "", name: "Cloud", keywords: ["AWS"] },
    ];
    const saved = replaceProfile(ada, { ...profile(), skills: [plain, cloud] }).resume.skills;
    const { id } = createApplication(ada, { company: "Stripe", role: "Engineer" });
    updateApplication(agent, id, { excluded: [saved?.[1]?.id ?? ""] });
    const [change] = (await getApplicationPage(ada, id))?.review ?? [];
    expect(JSON.stringify(change)).toContain('"Go, SQL"');
  });

  it("is tailored once something was chosen for the job, and not by what is left of an entry", async () => {
    const skilled = { ...profile(), skills: [{ id: "", name: "Mathematics", keywords: [] }] };
    const [work] = replaceProfile(ada, skilled).resume.work ?? [];
    const [b1 = "", b2 = ""] = (work?.highlights ?? []).map((bullet) => bullet.id);
    const { id } = createApplication(ada, { company: "Stripe", role: "Engineer" });
    const tailored = async () => (await getApplicationPage(ada, id))?.tailored;
    const { sectionOrder } = getApplication(ada, id);
    const reword = { itemId: b1, field: "text" as const, text: "Shipped it", baseText: "" };
    expect(await tailored()).toBe(false);
    for (const [change, back] of [
      [{ pageTarget: 1 }, { pageTarget: null }],
      [{ excluded: [b2] }, { excluded: [] }],
      [{ rewordings: [reword] }, { rewordings: [] }],
      [{ templateId: "minimal" as const }, { templateId: "modern" as const }],
      [{ sectionOrder: ["skills", "work"] as const }, { sectionOrder }],
    ] as unknown as Parameters<typeof updateApplication>[2][][]) {
      updateApplication(ada, id, change ?? {});
      expect(await tailored(), JSON.stringify(change)).toBe(true);
      updateApplication(ada, id, back ?? {});
      expect(await tailored(), JSON.stringify(back)).toBe(false);
    }
    // Notes and the job aren't tailoring.
    updateApplication(ada, id, { notes: "Ask Sam", jobDescription: "All of it" });
    expect(await tailored()).toBe(false);

    updateApplication(ada, id, { excluded: [b2], rewordings: [reword] });
    expect(await tailored()).toBe(true);
    replaceProfile(ada, { ...skilled, work: [] });
    expect(await tailored()).toBe(false);
  });

  it("deletes, and says when it was gone already", async () => {
    const id = withChanges();
    expect(removeApplication(ada, id)).toEqual({ ok: true, value: undefined });
    expect(await getApplicationPage(ada, id)).toBeNull();
    expect(removeApplication(ada, id)).toEqual({ ok: false, error: "It was deleted already." });
  });
});
