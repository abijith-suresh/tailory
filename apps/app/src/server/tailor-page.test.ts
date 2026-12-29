import { EMPTY_RESUME, type ResumeSchema, resolveApplication } from "@tailory/core";
import { beforeEach, describe, expect, it } from "vitest";

import {
  createApplication,
  type DataContext,
  getApplication,
  getProfile,
  listChanges,
  replaceProfile,
  updateApplication,
} from "./data";
import { editApplication } from "./pages";
import { loadTailor, previewTailor, rewordInProfile, type TailorDraft } from "./tailor-page";
import { freshDatabase } from "./testing/database";
import { tailoringChanges } from "./tools";

const profile = (): ResumeSchema => {
  const base = structuredClone(EMPTY_RESUME);
  return {
    ...base,
    basics: {
      ...base.basics,
      name: "Ada Lovelace",
      email: "ada@example.com",
      label: "Engineer",
      summary: "Builds things.",
    },
    work: [
      {
        id: "job",
        name: "Acme",
        position: "Engineer",
        startDate: "2020-01",
        highlights: Array.from({ length: 40 }, (_, index) => ({
          id: `b${index}`,
          text: `Shipped improvement number ${index} to the checkout, cutting load time by a measurable amount for every shopper.`,
        })),
      },
    ],
  };
};

const draftOf = (application: Awaited<ReturnType<typeof getApplication>>): TailorDraft => ({
  excluded: application.excluded,
  rewordings: application.rewordings,
  sectionOrder: application.sectionOrder,
  pageTarget: application.pageTarget,
  autoFit: application.autoFit,
});

describe("the Tailor page's server side", () => {
  let you: DataContext;
  let applicationId: string;

  beforeEach(() => {
    const db = freshDatabase();
    you = { db, actor: { kind: "user" } };
    replaceProfile(you, profile());
    applicationId = createApplication(you, { company: "Northwind", role: "Staff" }).id;
  });

  it("loads the application with the profile, and nothing for an unknown id", () => {
    const state = loadTailor(you, applicationId);
    expect(state?.application.company).toBe("Northwind");
    expect(state?.profile.work?.[0]?.highlights).toHaveLength(40);
    expect(loadTailor(you, "nope")).toBeNull();
  });

  it("says what agents changed that waits, and which part of the page each is in", () => {
    const agent: DataContext = { db: you.db, actor: { kind: "agent", client: "Codex" } };
    expect(loadTailor(you, applicationId)?.review).toEqual([]);
    updateApplication(agent, applicationId, {
      role: "Lead",
      notes: "Hi",
      pageTarget: 1,
      excluded: ["b1", "contact:email", "job"],
      rewordings: [
        { itemId: "basics", field: "summary", text: "Builds shops.", baseText: "Builds things." },
        { itemId: "b2", field: "text", text: "Shipped it.", baseText: "" },
      ],
    });
    const panes = loadTailor(you, applicationId)?.review.map(({ path, pane }) => [
      path.slice(0, 2).join(" "),
      pane,
    ]);
    expect(panes).toEqual([
      ["notes", null],
      ["pageTarget", null],
      ["role", "job"],
      ["excluded b1", "work"],
      ["excluded contact:email", "basics"],
      ["excluded job", "work"],
      ["rewordings basics/summary", "summary"],
      ["rewordings b2/text", "work"],
    ]);
  });

  it("prints the draft as the page has it, without saving it", async () => {
    const application = getApplication(you, applicationId);
    const draft = { ...draftOf(application), pageTarget: 1, autoFit: false };
    const over = await previewTailor(you, applicationId, draft);
    expect(over?.page).toMatchObject({ fits: false, pageTarget: 1 });
    expect(over?.page.linesOver).toBeGreaterThan(0);
    expect(over?.preview?.blocks.some((block) => block.item === "job")).toBe(true);
    expect(over?.trail).toBeNull();

    const fewer = await previewTailor(you, applicationId, {
      ...draft,
      excluded: Array.from({ length: 30 }, (_, index) => `b${index}`),
    });
    expect(fewer?.page.fits).toBe(true);
    // Nothing was written.
    expect(getApplication(you, applicationId).pageTarget).toBeNull();
    expect(await previewTailor(you, applicationId, { excluded: "all" })).toBeNull();
  });

  it("measures each step towards the target for the fit moment", async () => {
    const application = getApplication(you, applicationId);
    const result = await previewTailor(
      you,
      applicationId,
      { ...draftOf(application), pageTarget: 2, autoFit: true },
      { trail: true }
    );
    const trail = result?.trail ?? [];
    expect(trail.length).toBeGreaterThan(0);
    expect(trail[0]?.stepIndex).toBe(0);
    expect(trail.at(-1)?.linesOver).toBe(result?.page.fits ? 0 : result?.page.linesOver);
  });

  const lineText = () => getProfile(you).resume.work?.[0]?.highlights?.[1]?.text ?? "";

  it("saves new wording to the profile too, and drops the application's own", () => {
    editApplication(you, applicationId, {
      type: "reword",
      itemId: "b1",
      field: "text",
      text: "Shipped a faster checkout.",
      seen: [lineText()],
    });
    expect(getApplication(you, applicationId).rewordings).toHaveLength(1);

    const wording = {
      itemId: "b1",
      field: "text",
      text: "  Shipped a faster checkout for everyone. ",
    };
    // Both the profile's words and the application's own go, so the page has to have shown both.
    for (const theirs of [lineText(), "Shipped a faster checkout."]) {
      const seen = [lineText(), "Shipped a faster checkout."].filter((text) => text !== theirs);
      expect(rewordInProfile(you, applicationId, { ...wording, seen })).toMatchObject({
        ok: false,
        conflict: { clashes: [{ name: "this bullet", theirs }] },
      });
    }
    const result = rewordInProfile(you, applicationId, {
      ...wording,
      seen: [lineText(), "Shipped a faster checkout."],
    });
    expect(result).toEqual({ ok: true, value: undefined });
    const { resume } = getProfile(you);
    expect(resume.work?.[0]?.highlights?.[1]?.text).toBe("Shipped a faster checkout for everyone.");
    expect(getApplication(you, applicationId).rewordings).toEqual([]);
    const [change] = listChanges(you, { kind: "profile" }, { limit: 1 });
    expect(change).toMatchObject({
      summary: expect.stringContaining("from tailoring"),
      actor: { kind: "user" },
    });

    const headline = rewordInProfile(you, applicationId, {
      itemId: "basics",
      field: "label",
      text: "Staff engineer",
      seen: [getProfile(you).resume.basics.label ?? ""],
    });
    expect(headline.ok).toBe(true);
    expect(getProfile(you).resume.basics.label).toBe("Staff engineer");
  });

  it("refuses wording it can't put in the profile", () => {
    expect(
      rewordInProfile(you, applicationId, { itemId: "job", field: "name", text: "X", seen: [] })
    ).toEqual({ ok: false, error: "That bullet isn't in your profile any more." });
    expect(
      rewordInProfile(you, applicationId, { itemId: "b1", field: "text", text: " ", seen: [] })
    ).toMatchObject({ ok: false });
    expect(
      rewordInProfile(you, "nope", { itemId: "b1", field: "text", text: "X", seen: [] })
    ).toEqual({
      ok: false,
      error: "This application no longer exists.",
    });
  });
});

describe("an entry's lists in an application", () => {
  let you: DataContext;
  let applicationId: string;

  beforeEach(() => {
    const db = freshDatabase();
    you = { db, actor: { kind: "user" } };
    const base = profile();
    replaceProfile(you, {
      ...base,
      projects: [{ id: "ledger", name: "Ledger", keywords: ["Rust", "Kafka"], roles: ["Lead"] }],
    });
    applicationId = createApplication(you, { company: "Northwind", role: "Staff" }).id;
  });

  it("are reworded and left out by the tailor command, as bullets are", () => {
    const { resume: saved } = getProfile(you);
    const changes = tailoringChanges(saved, getApplication(you, applicationId), {
      exclude: ["ledger:roles"],
      reword: [{ itemId: "ledger:keywords", field: "text", text: "Kafka" }],
    });
    const { resume } = resolveApplication(saved, {
      excluded: changes.excluded ?? [],
      rewordings: changes.rewordings ?? [],
    });
    expect(resume.projects?.[0]).toMatchObject({ roles: [], keywords: ["Kafka"] });
  });

  it.each(["", "  ", " , , "])("can't be reworded to nothing with %o", (text) => {
    const { resume: saved } = getProfile(you);
    expect(() =>
      tailoringChanges(saved, getApplication(you, applicationId), {
        reword: [{ itemId: "ledger:keywords", field: "text", text }],
      })
    ).toThrow('"text" of ledger:keywords can\'t be reworded to nothing.');
  });

  it("are stored without their blank items, from the page and from the tailor command", () => {
    const reword = { itemId: "ledger:roles", field: "text", text: "Lead, , Designer," };
    const roles = getProfile(you).resume.projects?.[0]?.roles ?? [];
    editApplication(you, applicationId, { type: "reword", ...reword, seen: [roles.join(", ")] });
    expect(getApplication(you, applicationId).rewordings[0]?.text).toBe("Lead, Designer");

    const { resume: saved } = getProfile(you);
    const changes = tailoringChanges(saved, getApplication(you, applicationId), {
      reword: [{ ...reword, text: ",Designer, , Lead" }],
    });
    expect(changes.rewordings?.[0]?.text).toBe("Designer, Lead");
  });

  it("save back to the profile as a list", () => {
    const done = rewordInProfile(you, applicationId, {
      itemId: "ledger:keywords",
      field: "text",
      text: "Kafka,Go",
      seen: [getProfile(you).resume.projects?.[0]?.keywords?.join(", ") ?? ""],
    });
    expect(done).toEqual({ ok: true, value: undefined });
    expect(getProfile(you).resume.projects?.[0]?.keywords).toEqual(["Kafka", "Go"]);
    expect(getApplication(you, applicationId).rewordings).toEqual([]);
  });
});
