import { EMPTY_RESUME, type ResumeSchema } from "@tailory/core";
import { beforeEach, describe, expect, it } from "vitest";

import {
  getApplicationPage,
  keepEveryChange,
  removeApplication,
  reopenKept,
  reviseChangeLines,
  undoEveryLine,
} from "./application-page";
import {
  createApplication,
  type DataContext,
  getApplication,
  listPendingChanges,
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
    expect(page?.otherPending).toBe(0);
    expect(page?.marks).toEqual([
      expect.objectContaining({
        kind: "leave-out",
        who: "Claude",
        what: "Line",
        text: "Wrote the first program",
        // The reworded line before it is what prints there now.
        anchor: { text: "Shipped the engine", edge: "after", start: false },
      }),
      expect.objectContaining({
        kind: "reword",
        oldText: "Shipped the analytical engine",
        newText: "Shipped the engine",
        changeLines: 1,
      }),
    ]);
    expect(await getApplicationPage(ada, "missing")).toBeNull();
  });

  it("anchors a left-out first line to its entry's title, and a cut entry to the line before", async () => {
    const { id } = createApplication(ada, { company: "Stripe", role: "Engineer" });
    updateApplication(agent, id, { excluded: [ids.b1, ids.work] });
    const page = await getApplicationPage(ada, id);
    const anchors = page?.marks.map((mark) => (mark.kind === "leave-out" ? mark.anchor : null));
    expect(anchors).toEqual([
      // Acme is the first entry: back past it to the summary, else the name.
      { text: "Ada Lovelace", edge: "after", start: true },
      { text: "Ada Lovelace", edge: "after", start: true },
    ]);
  });

  it("says whether tightening would fit a resume that runs over", async () => {
    const { id } = createApplication(ada, { company: "Stripe", role: "Engineer" });
    updateApplication(ada, id, { pageTarget: 1, autoFit: false });
    const page = await getApplicationPage(ada, id);
    expect(page?.page?.fits).toBe(false);
    expect(page?.tightenFits).toEqual(expect.any(Boolean));
  });

  it("undoes a line, redoes it, and explains a conflict", async () => {
    const id = withChanges();
    const page = await getApplicationPage(ada, id);
    const reword = page?.marks.find((mark) => mark.kind === "reword");
    const undone = reviseChangeLines(ada, id, [reword?.line], "undo");
    expect(undone).toMatchObject({ ok: true });
    expect(getApplication(ada, id).rewordings).toEqual([]);

    expect(reviseChangeLines(ada, id, [reword?.line], "redo")).toMatchObject({ ok: true });
    // The agent rewords it again; the page's old mark can't undo it.
    updateApplication(agent, id, {
      rewordings: [
        {
          itemId: ids.b1,
          field: "text",
          text: "Built it",
          baseText: "Shipped the analytical engine",
        },
      ],
    });
    const before = await getApplicationPage(ada, id);
    updateApplication(agent, id, {
      rewordings: [
        {
          itemId: ids.b1,
          field: "text",
          text: "Built it twice",
          baseText: "Shipped the analytical engine",
        },
      ],
    });
    const stale = before?.marks.find((mark) => mark.kind === "reword");
    expect(reviseChangeLines(ada, id, [stale?.line], "undo")).toEqual({
      ok: false,
      error: "This line was changed again since. It now reads “Built it twice”.",
    });
    expect(reviseChangeLines(ada, id, "nonsense", "undo")).toMatchObject({ ok: false });
  });

  it("keeps all and takes it back; undoes all; deletes", async () => {
    const id = withChanges();
    const kept = keepEveryChange(ada, id);
    expect(kept.ok && kept.value.ids).toHaveLength(2);
    expect(listPendingChanges(ada, id)).toEqual([]);
    reopenKept(ada, id, kept.ok ? kept.value.ids : []);
    expect(listPendingChanges(ada, id)).toHaveLength(2);

    const undone = undoEveryLine(ada, id);
    expect(undone.ok && undone.value.lines).toHaveLength(2);
    expect(getApplication(ada, id)).toMatchObject({ rewordings: [], excluded: [] });

    expect(removeApplication(ada, id)).toEqual({ ok: true, value: undefined });
    expect(await getApplicationPage(ada, id)).toBeNull();
  });
});
