import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { EMPTY_RESUME, type ResumeSchema } from "@tailory/core";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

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
import { type Database, openDatabase, schema } from "./db";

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
  let database: Database;
  let dataDir: string;
  let ada: DataContext;
  let agent: DataContext;
  let ids: { work: string; b1: string; b2: string; b3: string };

  beforeAll(async () => {
    dataDir = mkdtempSync(path.join(tmpdir(), "tailory-app-page-"));
    database = await openDatabase({ dataDir, mode: "local" });
  });

  afterAll(async () => {
    await database.close();
    rmSync(dataDir, { recursive: true, force: true });
  });

  beforeEach(async () => {
    const { db } = database;
    await db.delete(schema.user).where(sql`${schema.user.id} = 'ada'`);
    await db.insert(schema.user).values({ id: "ada", name: "Ada", email: "ada@example.com" });
    ada = { db, userId: "ada", actor: { kind: "user" } };
    agent = { db, userId: "ada", actor: { kind: "agent", client: "Claude" } };
    const saved = await replaceProfile(ada, profile());
    const work = saved.resume.work?.[0];
    const [b1, b2, b3] = (work?.highlights ?? []).map((bullet) => bullet.id);
    ids = { work: work?.id as string, b1: b1 as string, b2: b2 as string, b3: b3 as string };
  });

  /** An application with the agent's two changes waiting: a reword, then a line left out. */
  const withChanges = async () => {
    const { id } = await createApplication(ada, { company: "Stripe", role: "Engineer" });
    await updateApplication(agent, id, {
      rewordings: [
        {
          itemId: ids.b1,
          field: "text",
          text: "Shipped the engine",
          baseText: "Shipped the analytical engine",
        },
      ],
    });
    await updateApplication(agent, id, { excluded: [ids.b2] });
    return id;
  };

  it("marks each line the agent changed, with where a left-out line sat", async () => {
    const id = await withChanges();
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
    const { id } = await createApplication(ada, { company: "Stripe", role: "Engineer" });
    await updateApplication(agent, id, { excluded: [ids.b1, ids.work] });
    const page = await getApplicationPage(ada, id);
    const anchors = page?.marks.map((mark) => (mark.kind === "leave-out" ? mark.anchor : null));
    expect(anchors).toEqual([
      // Acme is the first entry: back past it to the summary, else the name.
      { text: "Ada Lovelace", edge: "after", start: true },
      { text: "Ada Lovelace", edge: "after", start: true },
    ]);
  });

  it("says whether tightening would fit a resume that runs over", async () => {
    const { id } = await createApplication(ada, { company: "Stripe", role: "Engineer" });
    await updateApplication(ada, id, { pageTarget: 1, autoFit: false });
    const page = await getApplicationPage(ada, id);
    expect(page?.page?.fits).toBe(false);
    expect(page?.tightenFits).toEqual(expect.any(Boolean));
  });

  it("undoes a line, redoes it, and explains a conflict", async () => {
    const id = await withChanges();
    const page = await getApplicationPage(ada, id);
    const reword = page?.marks.find((mark) => mark.kind === "reword");
    const undone = await reviseChangeLines(ada, id, [reword?.line], "undo");
    expect(undone).toMatchObject({ ok: true });
    expect((await getApplication(ada, id)).rewordings).toEqual([]);

    expect(await reviseChangeLines(ada, id, [reword?.line], "redo")).toMatchObject({ ok: true });
    // The agent rewords it again; the page's old mark can't undo it.
    await updateApplication(agent, id, {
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
    await updateApplication(agent, id, {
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
    expect(await reviseChangeLines(ada, id, [stale?.line], "undo")).toEqual({
      ok: false,
      error: "This line was changed again since. It now reads “Built it twice”.",
    });
    expect(await reviseChangeLines(ada, id, "nonsense", "undo")).toMatchObject({ ok: false });
  });

  it("keeps all and takes it back; undoes all; deletes", async () => {
    const id = await withChanges();
    const kept = await keepEveryChange(ada, id);
    expect(kept.ok && kept.value.ids).toHaveLength(2);
    expect(await listPendingChanges(ada, id)).toEqual([]);
    await reopenKept(ada, id, kept.ok ? kept.value.ids : []);
    expect(await listPendingChanges(ada, id)).toHaveLength(2);

    const undone = await undoEveryLine(ada, id);
    expect(undone.ok && undone.value.lines).toHaveLength(2);
    expect(await getApplication(ada, id)).toMatchObject({ rewordings: [], excluded: [] });

    expect(await removeApplication(ada, id)).toEqual({ ok: true, value: undefined });
    expect(await getApplicationPage(ada, id)).toBeNull();
  });
});
