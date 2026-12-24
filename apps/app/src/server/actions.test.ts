import { EMPTY_RESUME, type ResumeSchema } from "@tailory/core";
import { beforeEach, describe, expect, it } from "vitest";

import {
  eraseData,
  exportFile,
  keepAll,
  keepOne,
  pendingChangesView,
  undoAll,
  undoOne,
} from "./actions";
import {
  createApplication,
  type DataContext,
  getApplication,
  getProfile,
  listChanges,
  replaceProfile,
  updateApplication,
} from "./data";
import { createApplicationFromForm } from "./pages";
import { freshDatabase } from "./testing/database";

const profile = (): ResumeSchema => ({
  ...structuredClone(EMPTY_RESUME),
  basics: { ...structuredClone(EMPTY_RESUME).basics, name: "Ada Lovelace" },
  work: [
    {
      id: "",
      name: "Acme",
      position: "Engineer",
      highlights: [
        { id: "", text: "Shipped the analytical engine" },
        { id: "", text: "Wrote the first program" },
      ],
    },
  ],
  sectionOrder: ["work", "summary"],
});

describe("the web app's review, export and erase actions", () => {
  let ada: DataContext;
  let agent: DataContext;
  let bullets: string[];

  beforeEach(() => {
    const db = freshDatabase();
    ada = { db, actor: { kind: "user" } };
    agent = { ...ada, actor: { kind: "agent", client: "claude-code" } };
    const saved = replaceProfile(ada, profile());
    bullets = (saved.resume.work?.[0]?.highlights ?? []).map((bullet) => bullet.id);
  });

  it("creates an application from the dialog, in the profile's section order", () => {
    const created = createApplicationFromForm(ada, {
      company: "Stripe",
      role: "Engineer",
      postingUrl: "https://stripe.example/jobs/1",
      jobDescription: "Payments.",
    });
    if (!created.ok) throw new Error(created.error);
    expect(getApplication(ada, created.value.id)).toMatchObject({
      company: "Stripe",
      postingUrl: "https://stripe.example/jobs/1",
      jobDescription: "Payments.",
      excluded: [],
      sectionOrder: expect.arrayContaining(["work", "summary"]),
    });
    expect(getApplication(ada, created.value.id).sectionOrder.slice(0, 2)).toEqual([
      "work",
      "summary",
    ]);
  });

  it("keeps or undoes the agent's changes, one or all", () => {
    const { id } = createApplication(ada, { company: "Stripe", role: "Engineer" });
    updateApplication(agent, id, { excluded: [bullets[0] as string] });
    updateApplication(agent, id, { excluded: bullets });
    const [newer, older] = pendingChangesView(ada, id) ?? [];

    expect(keepOne(ada, older?.id ?? "")).toEqual({ ok: true, value: undefined });
    // The older change can't be undone with the newer one on top of it.
    expect(undoOne(ada, older?.id ?? "")).toEqual({
      ok: false,
      error: expect.stringContaining("changed again since"),
    });
    expect(undoOne(ada, newer?.id ?? "")).toEqual({ ok: true, value: undefined });
    expect(keepOne(ada, newer?.id ?? "")).toEqual({
      ok: false,
      error: "This change was undone already.",
    });

    updateApplication(agent, id, { notes: "One" });
    updateApplication(agent, id, { notes: "Two" });
    expect(undoAll(ada, id)).toEqual({ ok: true, value: { count: 2 } });
    expect(getApplication(ada, id).notes).toBe("");
    updateApplication(agent, id, { notes: "Three" });
    expect(keepAll(ada, id)).toEqual({ ok: true, value: { count: 1 } });
    expect(pendingChangesView(ada, id)).toEqual([]);
    expect(pendingChangesView(ada, "someone-elses")).toBeNull();
    expect(keepOne(ada, "no-such-change")).toEqual({
      ok: false,
      error: "That change is gone.",
    });
  });

  it("exports everything as one dated JSON file", () => {
    createApplication(ada, { company: "Stripe", role: "Engineer" });
    const file = exportFile(ada, new Date("2026-11-28T09:30:00.000Z"));
    expect(file.fileName).toBe("tailory-export-2026-11-28.json");
    expect(file.data.profile.resume.basics.name).toBe("Ada Lovelace");
    expect(file.data.applications).toHaveLength(1);
  });

  it("erases the profile, every application and the change log", () => {
    createApplication(ada, { company: "Stripe", role: "Engineer" });

    expect(eraseData(ada)).toEqual({ erased: true, applications: 1 });
    expect(listChanges(ada)).toEqual([]);
    expect(getProfile(ada).updatedAt).toBeNull();
  });
});
