import { EMPTY_RESUME, type ResumeSchema } from "@tailory/core";
import { beforeEach, describe, expect, it } from "vitest";

import { eraseData, exportFile } from "./actions";
import {
  createApplication,
  type DataContext,
  getApplication,
  getProfile,
  listChanges,
  replaceProfile,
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

describe("the web app's export and erase actions", () => {
  let ada: DataContext;

  beforeEach(() => {
    const db = freshDatabase();
    ada = { db, actor: { kind: "user" } };
    replaceProfile(ada, profile());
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
