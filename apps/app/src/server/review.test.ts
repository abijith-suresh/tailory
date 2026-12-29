import { EMPTY_RESUME, profileSectionOrder, type ResumeSchema } from "@tailory/core";
import { beforeEach, describe, expect, it } from "vitest";

import { describeReview } from "../lib/review";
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

  it("shows what the page target and the template were set to, and what they were", () => {
    const { id } = createApplication(you, { company: "Stripe", role: "Engineer" });
    updateApplication(agent, id, { pageTarget: 1, templateId: "minimal" });
    const labels = () => reviewApplication(you, id).map(({ title, label }) => ({ title, label }));
    expect(labels()).toEqual(
      expect.arrayContaining([
        { title: "set the page target", label: "page target: 1 page" },
        { title: "changed the template", label: "template: Minimal, was Modern" },
      ])
    );

    updateApplication(you, id, { pageTarget: 2 });
    updateApplication(agent, id, { pageTarget: 1 });
    expect(labels()).toContainEqual({
      title: "changed the page target",
      label: "page target: 1 page, was 2 pages",
    });
    updateApplication(agent, id, { pageTarget: null });
    expect(labels()).toContainEqual({
      title: "removed the page target",
      label: "page target: none, was 2 pages",
    });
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

  it("shows a new username in a link without an address", () => {
    const link = (username: string) => (resume: ResumeSchema) => ({
      ...resume,
      basics: {
        ...resume.basics,
        profiles: [{ id: "chat", network: "Skype", username, url: "" }],
      },
    });
    updateProfile(you, link("maya.f"));
    updateProfile(agent, link("maya"));
    expect(reviewProfile(you)).toMatchObject([
      { title: "changed the Skype link", before: "Skype: maya.f", after: "Skype: maya" },
    ]);
  });

  it("says what an order was and is", () => {
    updateProfile(agent, (resume) => ({ ...resume, work: resume.work?.toReversed() }));
    expect(reviewProfile(you)).toMatchObject([
      {
        title: "changed the order of experience",
        before: "Engineer, Acme\nEngineer, Globex",
        after: "Engineer, Globex\nEngineer, Acme",
      },
    ]);
  });

  it("tells two stints in the same role apart by their dates when they swap places", () => {
    const stints = ["2015", "2021"].map((startDate) => ({
      id: startDate,
      name: "Acme",
      position: "Dev",
      startDate,
    }));
    updateProfile(you, (resume) => ({ ...resume, work: stints }));
    updateProfile(agent, (resume) => ({ ...resume, work: resume.work?.toReversed() }));
    expect(reviewProfile(you)).toMatchObject([
      {
        title: "changed the order of experience",
        before: "Dev, Acme, 2015\nDev, Acme, 2021",
        after: "Dev, Acme, 2021\nDev, Acme, 2015",
      },
    ]);
  });

  it("tells references without a name apart by what they say when they swap places", () => {
    const references = ["Kind", "Quick"].map((reference) => ({
      id: reference,
      name: "",
      reference,
    }));
    updateProfile(you, (resume) => ({ ...resume, references }));
    updateProfile(agent, (resume) => ({ ...resume, references: resume.references?.toReversed() }));
    expect(reviewProfile(you)).toMatchObject([{ before: "Kind\nQuick", after: "Quick\nKind" }]);
  });

  it("shows a new username in a link whose address stays", () => {
    const link = (username: string) => (resume: ResumeSchema) => ({
      ...resume,
      basics: {
        ...resume.basics,
        profiles: [{ id: "gh", network: "GitHub", username, url: "https://github.com/maya" }],
      },
    });
    updateProfile(you, link("maya"));
    updateProfile(agent, link("someone-else"));
    expect(reviewProfile(you)).toMatchObject([
      {
        title: "changed the GitHub link",
        before: "https://github.com/maya",
        after: "https://github.com/maya\nGitHub: someone-else",
      },
    ]);
  });

  it("shows a change to a field that prints the same", () => {
    updateProfile(you, (resume) => {
      Object.assign(resume.work?.[0] ?? {}, { startDate: "2020-03-01" });
      return { ...resume, skills: [{ id: "s", name: "Data", keywords: ["SQL", "R"] }] };
    });
    updateProfile(agent, (resume) => {
      Object.assign(resume.work?.[0] ?? {}, { startDate: "2020-03-28" });
      return { ...resume, skills: [{ id: "s", name: "Data", keywords: ["SQL, R"] }] };
    });
    expect(reviewProfile(you)).toMatchObject([
      { title: "changed the start", before: "2020-03-01", after: "2020-03-28" },
      { title: "changed the skills", before: "SQL\nR", after: "SQL, R" },
    ]);
  });

  it("shows a section with nothing in it that moved, and not the usual order spelled out", () => {
    updateProfile(agent, (resume) => ({ ...resume, sectionOrder: profileSectionOrder({}) }));
    expect(reviewProfile(you)).toEqual([]);

    const moved = profileSectionOrder({}).toReversed();
    updateProfile(agent, (resume) => ({ ...resume, sectionOrder: moved }));
    const [item] = reviewProfile(you);
    expect(item).toMatchObject({ title: "changed the section order" });
    expect(item?.after).not.toBe(item?.before);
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
      { title: "added the name", who: ["Claude"], entry },
      { title: "added the link", who: ["Claude"], entry },
    ]);
  });
});

describe("an entry's lists and the fields beside them, in words", () => {
  let you: DataContext;
  let agent: DataContext;

  beforeEach(() => {
    const db = freshDatabase();
    you = { db, actor: { kind: "user" } };
    agent = { db, actor: { kind: "agent", client: "Claude" } };
    replaceProfile(you, {
      ...profile(),
      basics: {
        ...EMPTY_RESUME.basics,
        phone: "+44 20 7946 0000",
        location: { city: "Leeds", region: "Yorkshire", countryCode: "GB" },
      },
      education: [{ id: "uni", institution: "Leeds", courses: ["Logic", "Databases"] }],
      projects: [
        {
          id: "ledger",
          name: "Ledger",
          type: "library",
          roles: ["Lead"],
          keywords: ["Rust", "Kafka"],
        },
      ],
    });
  });

  const said = (items: ReturnType<typeof reviewProfile>) =>
    items.map(({ title, before, after }) => ({ title, before, after }));

  it.each([
    ["uni:courses", "Courses: Logic, Databases"],
    ["ledger:roles", "Roles: Lead"],
    ["ledger:keywords", "Keywords: Rust, Kafka"],
    ["contact:location", "Leeds, Yorkshire, UK"],
  ])("says %s was left out, and put back", (itemId, text) => {
    const { id } = createApplication(you, { company: "Stripe", role: "Engineer" });
    updateApplication(agent, id, { excluded: [itemId] });
    expect(said(reviewApplication(you, id))).toEqual([
      { title: "left this out", before: text, after: null },
    ]);

    const other = createApplication(you, { company: "Acme", role: "Engineer" }).id;
    updateApplication(you, other, { excluded: [itemId] });
    updateApplication(agent, other, { excluded: [] });
    expect(said(reviewApplication(you, other))).toEqual([
      { title: "put this back", before: null, after: text },
    ]);
  });

  it.each([
    ["uni:courses", "Logic, Databases", "Logic"],
    ["ledger:roles", "Lead", "Author"],
    ["ledger:keywords", "Rust, Kafka", "Kafka"],
  ])("says what %s was reworded from and to", (itemId, before, after) => {
    const { id } = createApplication(you, { company: "Stripe", role: "Engineer" });
    updateApplication(agent, id, {
      rewordings: [{ itemId, field: "text", text: after, baseText: before }],
    });
    expect(said(reviewApplication(you, id))).toEqual([{ title: "reworded this", before, after }]);
  });

  it("counts reworded bullets alone, and names the section of a reworded list", () => {
    const { id } = createApplication(you, { company: "Stripe", role: "Engineer" });
    const bullet = getProfile(you).resume.work?.[0]?.highlights?.[0]?.id ?? "";
    updateApplication(agent, id, {
      rewordings: [
        { itemId: bullet, field: "text", text: "Led Acme", baseText: "Joined Acme" },
        { itemId: "uni:courses", field: "text", text: "Logic", baseText: "Logic, Databases" },
        { itemId: "ledger:keywords", field: "text", text: "Kafka", baseText: "Rust, Kafka" },
      ],
    });
    expect(describeReview(reviewApplication(you, id))).toMatch(
      /^changed (education and projects|projects and education) and reworded 1 bullet$/
    );
  });

  it("says what changed in each field of an entry and the place, with before and after", () => {
    updateProfile(agent, (resume) => {
      if (resume.basics.location) resume.basics.location.region = "West Yorkshire";
      Object.assign(resume.education?.[0] ?? {}, {
        url: "https://leeds.example",
        courses: ["Logic"],
      });
      Object.assign(resume.projects?.[0] ?? {}, {
        type: "application",
        roles: ["Lead", "Author"],
        keywords: ["Rust"],
      });
      return resume;
    });

    expect(said(reviewProfile(you))).toEqual(
      expect.arrayContaining([
        { title: "changed the region", before: "Yorkshire", after: "West Yorkshire" },
        { title: "added the link", before: "", after: "https://leeds.example" },
        { title: "changed the courses", before: "Logic, Databases", after: "Logic" },
        { title: "changed the type", before: "library", after: "application" },
        { title: "changed the roles", before: "Lead", after: "Lead, Author" },
        { title: "changed the keywords", before: "Rust, Kafka", after: "Rust" },
      ])
    );
    expect(reviewProfile(you)).toHaveLength(6);
  });
});

describe("new facts", () => {
  let you: DataContext;
  let agent: DataContext;

  beforeEach(() => {
    const db = freshDatabase();
    you = { db, actor: { kind: "user" } };
    agent = { db, actor: { kind: "agent", client: "Claude" } };
  });

  const reword = (id: string, text: string) => ({
    rewordings: [{ itemId: id, field: "text", text, baseText: "Joined Acme" }],
  });
  const firstLine = () => getProfile(you).resume.work?.[0]?.highlights?.[0]?.id ?? "";

  it("are what the person never kept, in the profile and in an application's wording", () => {
    replaceProfile(you, profile());
    updateProfile(agent, (resume) => {
      const [line] = resume.work?.[0]?.highlights ?? [];
      if (line) line.text = "Joined Acme and cut costs by 12%";
      resume.work?.push({ id: "", name: "Initech", position: "Engineer", highlights: [] });
      return resume;
    });
    const facts = () => reviewProfile(you).map(({ title, facts }) => [title, facts]);
    expect(facts()).toEqual([
      ["reworded this bullet", ["12%"]],
      ["added Engineer, Initech", ["Initech"]],
    ]);

    // An application's wording may not lean on what still waits in the profile.
    const { id } = createApplication(you, { company: "Stripe", role: "Engineer" });
    updateApplication(agent, id, reword(firstLine(), "Cut costs at Acme by 12% for Stripe"));
    expect(reviewApplication(you, id)).toMatchObject([{ facts: ["12%"] }]);

    const items = reviewProfile(you).map(({ path, version }) => ({ path: [...path], version }));
    answerReview(you, "keep", { target: { kind: "profile" }, items });
    expect(reviewApplication(you, id)).toMatchObject([{ facts: [] }]);
  });

  it("aren't pointed out once the person kept them in the wording before", () => {
    replaceProfile(you, profile());
    const { id } = createApplication(you, { company: "Stripe", role: "Engineer" });
    updateApplication(you, id, reword(firstLine(), "Joined Acme, 12% cheaper"));
    updateApplication(agent, id, reword(firstLine(), "Made Acme 12% cheaper and 30% faster"));
    expect(reviewApplication(you, id)).toMatchObject([{ facts: ["30%"] }]);
  });

  it("aren't pointed out in a first profile, or in a section that is new", () => {
    updateProfile(agent, profile);
    expect(reviewProfile(you).flatMap(({ facts }) => facts)).toEqual([]);

    updateProfile(you, profile);
    updateProfile(agent, (resume) => ({
      ...resume,
      awards: [{ id: "", title: "Engineer of 2021", awarder: "Initech" }],
    }));
    expect(reviewProfile(you).flatMap(({ facts }) => facts)).toEqual([]);
  });
});
