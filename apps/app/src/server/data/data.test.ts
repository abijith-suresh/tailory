import { readFileSync } from "node:fs";
import { EMPTY_RESUME, type ResumeSchema } from "@tailory/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { freshDatabase } from "../testing/database";
import {
  type Actor,
  type ChangeTarget,
  createApplication,
  type DataContext,
  deleteApplication,
  eraseEverything,
  exportEverything,
  getApplication,
  getProfile,
  keepEdits,
  listApplications,
  listChanges,
  listWaiting,
  readPending,
  replaceProfile,
  undoChange,
  undoEdits,
  updateApplication,
  updateProfile,
} from ".";

const user: Actor = { kind: "user" };
const agent: Actor = { kind: "agent", client: "claude-code" };

const resume = (name: string, bullets: string[] = []): ResumeSchema => ({
  ...structuredClone(EMPTY_RESUME),
  basics: { ...structuredClone(EMPTY_RESUME).basics, name },
  work: [
    {
      id: "",
      name: "Acme",
      position: "Engineer",
      highlights: bullets.map((text) => ({ id: "", text })),
    },
  ],
});

describe("the data layer", () => {
  let you: DataContext;

  afterEach(() => {
    vi.useRealTimers();
  });

  beforeEach(() => {
    you = { db: freshDatabase(), actor: user };
  });

  describe("the profile", () => {
    it("is empty before the first write", () => {
      const profile = getProfile(you);
      expect(profile.updatedAt).toBeNull();
      expect(profile.resume.basics.name).toBe("");
      expect(profile.resume.work).toEqual([]);
      expect(listChanges(you)).toEqual([]);
    });

    it("normalizes what it stores and logs the change with its actor", () => {
      const { changed, ...saved } = replaceProfile(
        { ...you, actor: agent },
        resume("  Alice  ", ["Built it"])
      );
      expect(changed).toBe(true);
      expect(saved.resume.basics.name).toBe("Alice");
      const bullet = saved.resume.work?.[0]?.highlights?.[0];
      expect(bullet?.id).toMatch(/^[0-9a-f-]{36}$/);

      expect(getProfile(you)).toEqual(saved);
      const [change] = listChanges(you, { kind: "profile" });
      expect(change).toMatchObject({
        target: { kind: "profile" },
        actor: { kind: "agent", client: "claude-code" },
        summary: "Replaced the profile",
      });
    });

    it("changes through an update function, and logs nothing when nothing changes", () => {
      replaceProfile(you, resume("Alice"));
      const updated = updateProfile(
        you,
        (current) => ({ ...current, basics: { ...current.basics, label: "Engineer" } }),
        "Set the headline"
      );
      expect(updated.resume.basics.label).toBe("Engineer");
      updateProfile(you, (current) => current);
      expect(listChanges(you).map((change) => change.summary)).toEqual([
        "Set the headline",
        "Replaced the profile",
      ]);
    });

    it("writes and logs nothing when the update throws", () => {
      expect(() =>
        updateProfile(you, () => {
          throw new Error("no");
        })
      ).toThrow("no");
      expect(getProfile(you).updatedAt).toBeNull();
      expect(listChanges(you)).toEqual([]);
    });

    it("undoes back to the earlier profile, then to none", () => {
      replaceProfile(you, resume("Alice"));
      replaceProfile(you, resume("Alice Smith"));
      const [second, first] = listChanges(you);

      undoChange(you, second?.id as string);
      expect(listChanges(you)[0]?.summary).toBe("Undid: Replaced the profile");
      expect(getProfile(you).resume.basics.name).toBe("Alice");

      undoChange(you, first?.id as string);
      expect(getProfile(you)).toMatchObject({ updatedAt: null });
      expect(getProfile(you).resume.basics.name).toBe("");
    });
  });

  describe("applications", () => {
    it("creates one drafting, and logs it", () => {
      const created = createApplication(
        { ...you, actor: agent },
        { company: " Stripe ", role: "Engineer", jobDescription: "Build payments" }
      );
      expect(created).toMatchObject({
        company: "Stripe",
        role: "Engineer",
        status: "drafting",
        archived: false,
        jobDescription: "Build payments",
      });
      expect(getApplication(you, created.id)).toEqual(created);
      const [change] = listChanges(you, { kind: "application", id: created.id });
      expect(change).toMatchObject({
        summary: "Created Stripe, Engineer",
        actor: { kind: "agent", client: "claude-code" },
      });
    });

    it("lists by status, archived, and text in the company or role", () => {
      const stripe = createApplication(you, { company: "Stripe", role: "Engineer" });
      const linear = createApplication(you, { company: "Linear", role: "Designer" });
      const odd = createApplication(you, { company: "100% Co", role: "Ops_Lead" });
      updateApplication(you, linear.id, { status: "applied" });
      updateApplication(you, odd.id, { archived: true });

      const ids = (filter: Parameters<typeof listApplications>[1]) =>
        listApplications(you, filter)
          .map((application) => application.id)
          .sort();

      expect(ids({})).toEqual([stripe.id, linear.id, odd.id].sort());
      expect(ids({ status: "applied" })).toEqual([linear.id]);
      expect(ids({ status: ["drafting", "applied"], archived: false })).toEqual(
        [stripe.id, linear.id].sort()
      );
      expect(ids({ status: [] })).toEqual([]);
      expect(ids({ archived: true })).toEqual([odd.id]);
      expect(ids({ search: "strip" })).toEqual([stripe.id]);
      expect(ids({ search: "DESIGN" })).toEqual([linear.id]);
      expect(ids({ search: "%" })).toEqual([odd.id]);
      expect(ids({ search: "o_s" })).toEqual([]);
      expect(ids({ search: "s%l" })).toEqual([]);
      expect(ids({ search: "s_lead" })).toEqual([odd.id]);
      const accented = createApplication(you, { company: "Éclair", role: "Chef" });
      expect(ids({ search: "éclair" })).toEqual([accented.id]);
      updateApplication(you, odd.id, { notes: "Later" });
      expect(listApplications(you)[0]?.id).toBe(odd.id);
    });

    it("moves the status and keeps the dates in step", () => {
      const created = createApplication(you, { company: "Stripe", role: "Engineer" });
      vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 1000 });
      const applied = updateApplication(you, created.id, { status: "applied" });
      expect(applied.appliedAt).not.toBeNull();
      expect(applied.closedAt).toBeNull();
      expect(applied.statusChangedAt > created.statusChangedAt).toBe(true);
      const rejected = updateApplication(you, created.id, {
        status: "closed",
        outcome: "rejected",
      });
      expect(rejected).toMatchObject({ status: "closed", outcome: "rejected", offer: false });
      expect(rejected.appliedAt).toBe(applied.appliedAt);
      expect(rejected.closedAt).not.toBeNull();
      expect(
        listChanges(you)
          .slice(0, 2)
          .map((change) => change.summary)
      ).toEqual([
        "Moved Stripe, Engineer to closed (rejected)",
        "Moved Stripe, Engineer to applied",
      ]);
      const reopened = updateApplication(you, created.id, { status: "interviewing" });
      expect(reopened).toMatchObject({ outcome: null, closedAt: null });
    });

    it("refuses to close without an outcome, and changes nothing", () => {
      const created = createApplication(you, { company: "Stripe", role: "Engineer" });
      expect(() => updateApplication(you, created.id, { status: "closed" })).toThrow(
        expect.objectContaining({
          code: "invalid",
          message: expect.stringContaining("outcome"),
        })
      );
      expect(getApplication(you, created.id).status).toBe("drafting");
      expect(listChanges(you)).toHaveLength(1);
    });

    it("flags an offer without moving the status", () => {
      const created = createApplication(you, { company: "Stripe", role: "Engineer" });
      const interviewing = updateApplication(you, created.id, { status: "interviewing" });
      const offer = updateApplication(you, created.id, { offer: true });
      expect(offer).toMatchObject({ status: "interviewing", offer: true });
      expect(offer.statusChangedAt).toBe(interviewing.statusChangedAt);
      expect(listChanges(you)[0]?.summary).toBe("Marked an offer from Stripe, Engineer");
      const declined = updateApplication(you, created.id, {
        status: "closed",
        outcome: "declined",
      });
      expect(declined).toMatchObject({ offer: false, outcome: "declined" });
    });

    it("starts from a section order that waits in the profile, and has it wait too", () => {
      replaceProfile(you, { ...resume("Alice"), sectionOrder: ["work", "skills"] });
      const accepted = getProfile(you).resume.sectionOrder;
      const by: DataContext = { ...you, actor: agent };
      updateProfile(by, (current) => ({ ...current, sectionOrder: ["skills", "work"] }));
      const { sectionOrder } = getProfile(you).resume;
      const { id, ...created } = createApplication(you, { company: "Stripe", role: "Engineer" });
      expect(created.sectionOrder).toEqual(sectionOrder);

      const target = { kind: "application", id } as const;
      const waits = listWaiting(you.db, target);
      expect(waits).toMatchObject([{ path: ["sectionOrder"], agents: ["claude-code"] }]);
      undoEdits(you, target, waits);
      expect(getApplication(you, id).sectionOrder).toEqual(accepted);

      const profile = { kind: "profile" } as const;
      keepEdits(you, profile, listWaiting(you.db, profile));
      const later = createApplication(you, { company: "Linear", role: "Engineer" });
      expect(later.sectionOrder).toEqual(sectionOrder);
      expect(listWaiting(you.db, { kind: "application", id: later.id })).toEqual([]);
    });

    it("starts from the profile's section order, and keeps its own after", () => {
      replaceProfile(you, {
        ...resume("Alice"),
        sectionOrder: ["summary", "skills", "education"],
      });
      const created = createApplication(you, { company: "Stripe", role: "Engineer" });
      expect(created.sectionOrder.slice(0, 3)).toEqual(["summary", "skills", "education"]);

      updateProfile(you, (current) => ({ ...current, sectionOrder: ["work"] }));
      expect(getApplication(you, created.id).sectionOrder[1]).toBe("skills");
      const later = createApplication(you, { company: "Linear", role: "Engineer" });
      expect(later.sectionOrder.slice(0, 2)).toEqual(["summary", "work"]);
    });

    it("changes job fields, notes, archive and tailoring, normalized against the profile", () => {
      const profile = replaceProfile(you, resume("Alice", ["Built it"]));
      const bulletId = profile.resume.work?.[0]?.highlights?.[0]?.id as string;
      const created = createApplication(you, { company: "Stripe", role: "Engineer" });

      const updated = updateApplication(you, created.id, {
        role: "Staff Engineer",
        notes: "Recruiter: Sam",
        excluded: [bulletId],
        rewordings: [{ itemId: bulletId, field: "text", text: "Built it fast", baseText: "" }],
        pageTarget: 1,
        templateId: "minimal",
      });
      expect(updated).toMatchObject({
        id: created.id,
        createdAt: created.createdAt,
        role: "Staff Engineer",
        notes: "Recruiter: Sam",
        excluded: [bulletId],
        pageTarget: 1,
        templateId: "minimal",
      });
      expect(updated.rewordings).toHaveLength(1);
      expect(listChanges(you)[0]?.summary).toBe(
        "Changed the role, notes, left-out items, wording, template, page target of Stripe, Staff Engineer"
      );

      updateApplication(you, created.id, { archived: true });
      expect(listChanges(you)[0]?.summary).toBe("Archived Stripe, Staff Engineer");
    });

    it("logs nothing for an update that changes nothing", () => {
      const created = createApplication(you, { company: "Stripe", role: "Engineer" });
      updateApplication(you, created.id, { company: "Stripe", status: "drafting" });
      expect(listChanges(you)).toHaveLength(1);
    });

    it("deletes one, and undoing the delete brings it back", () => {
      const created = createApplication(you, { company: "Stripe", role: "Engineer" });
      deleteApplication(you, created.id);
      expect(() => getApplication(you, created.id)).toThrow(
        expect.objectContaining({
          code: "not_found",
        })
      );
      const [deleted] = listChanges(you, { kind: "application", id: created.id });
      expect(deleted?.summary).toBe("Deleted Stripe, Engineer");

      undoChange(you, deleted?.id as string);
      expect(getApplication(you, created.id)).toMatchObject({
        id: created.id,
        company: "Stripe",
        createdAt: created.createdAt,
      });
    });

    it("undoes an update, undoes the undo, and undoes a create", () => {
      const created = createApplication(you, { company: "Stripe", role: "Engineer" });
      updateApplication(you, created.id, { notes: "First call went well" });
      const [update, create] = listChanges(you);

      undoChange(you, update?.id as string);
      expect(getApplication(you, created.id).notes).toBe("");

      undoChange(you, listChanges(you)[0]?.id as string);
      expect(getApplication(you, created.id).notes).toBe("First call went well");

      // The create can't be undone while later changes are in place.
      expect(() => undoChange(you, create?.id as string)).toThrow(
        expect.objectContaining({
          code: "conflict",
        })
      );
      updateApplication(you, created.id, { notes: "" });
      undoChange(you, create?.id as string);
      expect(listApplications(you)).toEqual([]);
    });

    it("refuses to undo a change something later changed again", () => {
      const created = createApplication(you, { company: "Stripe", role: "Engineer" });
      updateApplication(you, created.id, { notes: "One" });
      const [first] = listChanges(you);
      updateApplication(you, created.id, { notes: "Two" });
      expect(() => undoChange(you, first?.id as string)).toThrow(
        expect.objectContaining({
          code: "conflict",
        })
      );
      expect(getApplication(you, created.id).notes).toBe("Two");
    });
  });

  describe("the profile model", () => {
    it("names links by their site and gives each an id", () => {
      const saved = replaceProfile(you, {
        ...resume("Alice"),
        basics: {
          ...resume("Alice").basics,
          profiles: [
            { id: "", network: "", username: "", url: "https://gitlab.com/you" },
            { id: "", network: "", username: "", url: "https://you.example" },
          ],
        },
      });
      expect(saved.resume.basics.profiles).toEqual([
        {
          id: expect.any(String),
          network: "GitLab",
          username: "you",
          url: "https://gitlab.com/you",
        },
        { id: expect.any(String), network: "Website", username: "", url: "https://you.example" },
      ]);
      const ids = saved.resume.basics.profiles?.map((link) => link.id);
      // Saving again keeps the ids, so an application's left-out link stays left out.
      const again = updateProfile(you, (current) => ({
        ...current,
        basics: { ...current.basics, label: "Engineer" },
      }));
      expect(again.resume.basics.profiles?.map((link) => link.id)).toEqual(ids);
    });

    it("keeps volunteering, awards, certificates and languages", () => {
      const saved = replaceProfile(you, {
        ...resume("Alice"),
        volunteer: [
          {
            id: "",
            organization: "Code Club",
            position: "Mentor",
            startDate: "2019-01",
            highlights: [{ id: "", text: "Taught Python" }],
          },
        ],
        awards: [{ id: "", title: "Engineer of the Year", date: "2016-12", awarder: "Acme" }],
        certificates: [{ id: "", name: "AWS SA", issuer: "Amazon", date: "2020-03" }],
        languages: [{ id: "", language: "French", fluency: "Professional" }],
      });
      const { resume: stored } = getProfile(you);
      expect(stored).toEqual(saved.resume);
      expect(stored.volunteer?.[0]?.highlights?.[0]?.id).toMatch(/\S/);
      expect(stored.awards?.[0]).toMatchObject({ title: "Engineer of the Year", awarder: "Acme" });
      expect(stored.certificates?.[0]).toMatchObject({ name: "AWS SA", issuer: "Amazon" });
      expect(stored.languages?.[0]).toMatchObject({ language: "French", fluency: "Professional" });

      // An application can leave each of them out.
      const created = createApplication(you, { company: "Stripe", role: "Engineer" });
      const ids = [
        stored.volunteer?.[0]?.highlights?.[0]?.id,
        stored.awards?.[0]?.id,
        stored.certificates?.[0]?.id,
        stored.languages?.[0]?.id,
      ] as string[];
      const updated = updateApplication(you, created.id, { excluded: ids });
      expect(updated.excluded).toEqual(ids);
    });

    it("keeps its section order when an import replaces it", () => {
      replaceProfile(you, { ...resume("Alice"), sectionOrder: ["skills"] });
      const imported = replaceProfile(you, resume("Alice Smith"));
      expect(imported.resume.sectionOrder?.slice(0, 2)).toEqual(["summary", "skills"]);
    });
  });

  describe("reviewing what agents changed", () => {
    const profile = { kind: "profile" } as const;
    const claude = () => ({ ...you, actor: agent });
    const codex = () => ({ ...you, actor: { kind: "agent", client: "codex" } as const });
    const waiting = (target: ChangeTarget) =>
      listWaiting(you.db, target).map((edit) => edit.path.join("/"));
    const headline = (label: string) => (resume: ResumeSchema) => ({
      ...resume,
      basics: { ...resume.basics, label },
    });

    /** A profile with one job of three bullets, and an application for it. */
    const setUp = () => {
      const saved = replaceProfile(you, resume("Alice", ["One", "Two", "Three"]));
      const [b1, b2, b3] = (saved.resume.work?.[0]?.highlights ?? []).map((bullet) => bullet.id);
      const { id } = createApplication(you, { company: "Stripe", role: "Engineer" });
      return { id, target: { kind: "application", id }, b1, b2, b3 } as {
        id: string;
        target: ChangeTarget;
        b1: string;
        b2: string;
        b3: string;
      };
    };

    it("holds each thing an agent changed, and nothing the person did", () => {
      const { id, target, b1, b2 } = setUp();
      updateApplication(claude(), id, {
        excluded: [b2],
        rewordings: [{ itemId: b1, field: "text", text: "Uno", baseText: "One" }],
        status: "applied",
      });
      updateApplication(you, id, { notes: "Mine" });
      expect(waiting(target).sort()).toEqual(
        ["standing", `excluded/${b2}`, `rewordings/${b1}/text`].sort()
      );
      expect(readPending(you.db)).toEqual([id]);
      expect(waiting(profile)).toEqual([]);
    });

    it("undoes what an agent changed and keeps what the person changed since", () => {
      setUp();
      updateProfile(claude(), headline("Agent headline"));
      updateProfile(you, (current) => ({
        ...current,
        basics: { ...current.basics, email: "alice@example.com" },
        work: current.work?.map((job) => ({
          ...job,
          highlights: job.highlights?.map((line) =>
            line.text === "Two" ? { ...line, text: "Deux" } : line
          ),
        })),
      }));

      const undone = undoEdits(you, profile, listWaiting(you.db, profile));
      expect(undone).toMatchObject({ changedSince: 0, yours: [] });
      const { basics, work } = getProfile(you).resume;
      expect(basics).toMatchObject({ label: "", email: "alice@example.com" });
      expect(work?.[0]?.highlights?.map((line) => line.text)).toEqual(["One", "Deux", "Three"]);
      expect(waiting(profile)).toEqual([]);
    });

    it("lets the person's own edit of the same field win, and says so", () => {
      setUp();
      updateProfile(claude(), (current) => ({
        ...current,
        basics: { ...current.basics, label: "Agent headline", phone: "555" },
      }));
      const shown = listWaiting(you.db, profile);
      updateProfile(you, headline("My headline"));
      expect(waiting(profile)).toEqual(["basics/phone"]);

      expect(undoEdits(you, profile, shown)).toMatchObject({
        changedSince: 0,
        yours: [["basics", "label"]],
      });
      expect(getProfile(you).resume.basics).toMatchObject({ label: "My headline", phone: "" });
    });

    it("doesn't take the person's Undo and Redo for changes of their own", () => {
      setUp();
      updateProfile(claude(), (current) => ({
        ...current,
        basics: { ...current.basics, label: "Agent headline", phone: "555" },
      }));
      const { changeId } = undoEdits(you, profile, listWaiting(you.db, profile));
      undoChange(you, changeId as string);
      for (const edit of listWaiting(you.db, profile)) {
        expect(undoEdits(you, profile, [edit])).toMatchObject({ changedSince: 0, yours: [] });
      }
      expect(waiting(profile)).toEqual([]);
    });

    it("has nothing left to review once the person replaces the profile", () => {
      setUp();
      updateProfile(claude(), headline("Agent headline"));
      const { basics } = getProfile(you).resume;
      replaceProfile(you, { ...resume("Alice"), basics: { ...basics, name: "Alice" } });
      expect(waiting(profile)).toEqual([]);
      const [replaced] = listChanges(you, profile, { limit: 1 });
      undoChange(you, replaced?.id as string);
      expect(waiting(profile)).toEqual(["basics/label"]);
    });

    it("puts removed entries and lines back where they were, and takes added ones out", () => {
      setUp();
      const before = getProfile(you).resume;
      updateProfile(claude(), (current) => ({
        ...current,
        work: [
          { id: "", name: "Globex", position: "Lead" },
          ...(current.work ?? []).map((job) => ({
            ...job,
            highlights: [
              ...(job.highlights ?? []).filter((line) => line.text !== "Two").reverse(),
              { id: "", text: "Four" },
            ],
          })),
        ],
      }));
      undoEdits(you, profile, listWaiting(you.db, profile));
      expect(getProfile(you).resume).toEqual(before);
    });

    it("answers only what the page showed", () => {
      const { id, target, b1, b2 } = setUp();
      updateApplication(claude(), id, { excluded: [b1], notes: "One" });
      const shown = listWaiting(you.db, target);
      updateApplication(claude(), id, { excluded: [b1, b2], notes: "Two" });

      expect(keepEdits(you, target, shown)).toMatchObject({ changedSince: 1, yours: [] });
      expect(waiting(target).sort()).toEqual([`excluded/${b2}`, "notes"].sort());
      expect(getApplication(you, id)).toMatchObject({ excluded: [b1, b2], notes: "Two" });
    });

    it("takes back a Keep, and an Undo", () => {
      const { id, target, b1 } = setUp();
      updateApplication(claude(), id, { excluded: [b1] });
      const kept = keepEdits(you, target, listWaiting(you.db, target));
      expect(waiting(target)).toEqual([]);
      undoChange(you, kept.changeId as string);
      expect(waiting(target)).toEqual([`excluded/${b1}`]);

      const undone = undoEdits(you, target, listWaiting(you.db, target));
      expect(getApplication(you, id).excluded).toEqual([]);
      undoChange(you, undone.changeId as string);
      expect(getApplication(you, id).excluded).toEqual([b1]);
      expect(waiting(target)).toEqual([`excluded/${b1}`]);
    });

    it("names every agent that made a change what it is", () => {
      const { id, target } = setUp();
      updateApplication(claude(), id, { notes: "One" });
      updateApplication(codex(), id, { notes: "Two", pageTarget: 1 });
      const agents = Object.fromEntries(
        listWaiting(you.db, target).map((edit) => [edit.path[0], edit.agents])
      );
      expect(agents).toEqual({ notes: ["claude-code", "codex"], pageTarget: ["codex"] });

      // Once kept, only what comes after is named.
      keepEdits(you, target, listWaiting(you.db, target));
      updateApplication(codex(), id, { notes: "Three" });
      expect(listWaiting(you.db, target).map((edit) => edit.agents)).toEqual([["codex"]]);
    });

    it("undoes an application an agent added, unless the person has worked on it", () => {
      const add = () => createApplication(claude(), { company: "Stripe", role: "Engineer" }).id;
      const one = { kind: "application", id: add() } as const;
      expect(waiting(one)).toEqual(["id"]);
      const undone = undoEdits(you, one, listWaiting(you.db, one));
      expect(undone.removed).toBe(true);
      expect(listApplications(you)).toEqual([]);
      undoChange(you, undone.changeId as string);
      expect(getApplication(you, one.id).company).toBe("Stripe");
      expect(waiting(one)).toEqual(["id"]);

      updateApplication(claude(), one.id, { pageTarget: 1 });
      updateApplication(you, one.id, { notes: "Mine", role: "Staff engineer" });
      // It is the person's now, and what the agent chose for it goes on waiting.
      expect(listWaiting(you.db, one)).toMatchObject([
        { path: ["pageTarget"], agents: ["claude-code"] },
      ]);
      expect(undoEdits(you, one, listWaiting(you.db, one)).removed).toBe(false);
      // The company stays, since an application can't be without one.
      expect(getApplication(you, one.id)).toMatchObject({
        company: "Stripe",
        role: "Staff engineer",
        notes: "Mine",
        pageTarget: null,
      });
    });

    it("doesn't take away an application with something in it that nobody had seen", () => {
      const { id } = createApplication(claude(), { company: "Stripe", role: "Engineer" });
      const one = { kind: "application", id } as const;
      updateApplication(claude(), id, { pageTarget: 1 });
      const seen = listWaiting(you.db, one);
      const start = seen.filter(({ path }) => path[0] === "id");
      expect(seen).toHaveLength(2);

      // A newer version of one the page showed, or one more than it did.
      for (const more of [{ pageTarget: 2 }, { pageTarget: 1, notes: "Ask for Maria" }]) {
        updateApplication(claude(), id, more);
        for (const shown of [start, seen]) {
          expect(undoEdits(you, one, shown, seen)).toMatchObject({
            changeId: null,
            changedSince: 1,
            removed: false,
          });
        }
        expect(getApplication(you, id)).toMatchObject(more);
      }

      // The start alone, with all that waits in view.
      const now = listWaiting(you.db, one);
      expect(undoEdits(you, one, start)).toMatchObject({ removed: false, changedSince: 2 });
      expect(undoEdits(you, one, start, now)).toMatchObject({ removed: true, changedSince: 0 });
      expect(listApplications(you)).toEqual([]);
    });

    it("keeps the job of an application an agent added once the person moves it", () => {
      const { id } = createApplication(claude(), {
        company: "Stripe",
        role: "Engineer",
      });
      const one = { kind: "application", id } as const;
      updateApplication(claude(), id, { notes: "Referred" });
      updateApplication(you, id, { status: "applied" });
      expect(waiting(one)).toEqual(["notes"]);
      undoEdits(you, one, listWaiting(you.db, one));
      expect(getApplication(you, id)).toMatchObject({
        company: "Stripe",
        role: "Engineer",
        status: "applied",
        notes: "",
      });
      expect(waiting(one)).toEqual([]);
    });

    it("keeps an agent's new entry waiting when the person edits one line of it", () => {
      setUp();
      updateProfile(claude(), (current) => ({
        ...current,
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
      const [added] = getProfile(you).resume.projects ?? [];
      const [first, second] = added?.highlights ?? [];
      updateProfile(you, (current) => {
        const [line] = current.projects?.[0]?.highlights ?? [];
        if (line) line.text = "Built it";
        return current;
      });

      const at = `projects/${added?.id}`;
      expect(waiting(profile).sort()).toEqual([`${at}/highlights/${second?.id}`, `${at}/name`]);
      for (const edit of listWaiting(you.db, profile)) expect(edit.agents).toEqual(["claude-code"]);

      const undone = undoEdits(you, profile, listWaiting(you.db, profile));
      expect(undone.yours).toEqual([["projects", added?.id, "highlights", first?.id, "text"]]);
      expect(getProfile(you).resume.projects).toMatchObject([
        { id: added?.id, name: "", highlights: [{ id: first?.id, text: "Built it" }] },
      ]);
      expect(waiting(profile)).toEqual([]);
    });

    it("accepts nothing when the person only takes a line out of an agent's new entry", () => {
      setUp();
      updateProfile(claude(), (current) => ({
        ...current,
        projects: [{ id: "", name: "Tidepool", highlights: [{ id: "", text: "Shipped it" }] }],
      }));
      const whole = waiting(profile);
      updateProfile(you, (current) => ({
        ...current,
        projects: current.projects?.map((project) => ({ ...project, highlights: [] })),
      }));
      expect(waiting(profile)).toEqual(whole);
    });

    it("tells a change that was answered already from one that changed again", () => {
      const { id, target } = setUp();
      updateApplication(claude(), id, { notes: "One", pageTarget: 1 });
      const stale = listWaiting(you.db, target);
      undoEdits(you, target, stale);
      expect(keepEdits(you, target, stale)).toMatchObject({ changeId: null, changedSince: 0 });
      updateApplication(claude(), id, { notes: "Two" });
      expect(keepEdits(you, target, stale)).toMatchObject({ changeId: null, changedSince: 1 });
    });

    it("goes on naming the agents once their changes have left the log", () => {
      setUp();
      updateProfile(claude(), headline("Agent headline"));
      const [first] = listChanges(you);
      for (let count = 0; count < 60; count++) {
        updateProfile(you, (current) => ({
          ...current,
          basics: { ...current.basics, phone: String(count) },
        }));
      }
      const rows = you.db.prepare("SELECT count(*) AS count FROM change").get();
      expect(rows).toEqual({ count: 30 });
      expect(listWaiting(you.db, profile).map((edit) => edit.agents)).toEqual([["claude-code"]]);
      expect(() => undoChange(you, first?.id as string)).toThrow("It’s too late to undo that");
    });

    it("takes a whole new profile back to none", () => {
      replaceProfile(claude(), resume("Alice", ["One"]));
      undoEdits(you, profile, listWaiting(you.db, profile));
      expect(getProfile(you).updatedAt).toBeNull();
      expect(waiting(profile)).toEqual([]);
    });

    it("refuses an application that isn't there", () => {
      expect(() => keepEdits(you, { kind: "application", id: "nope" }, [])).toThrow(
        expect.objectContaining({ code: "not_found" })
      );
    });
  });

  describe("export and erase", () => {
    it("exports the profile and every application, archived ones too", () => {
      replaceProfile(you, resume("Alice"));
      const one = createApplication(you, { company: "Stripe", role: "Engineer" });
      updateApplication(you, one.id, { archived: true });
      createApplication(you, { company: "Linear", role: "Designer" });

      const exported = exportEverything(you, new Date("2026-11-28T00:00:00.000Z"));
      expect(exported).toMatchObject({
        format: "tailory-export",
        version: 4,
        exportedAt: "2026-11-28T00:00:00.000Z",
        profile: { resume: { basics: { name: "Alice" } } },
      });
      expect(exported.applications.map((application) => application.company).sort()).toEqual([
        "Linear",
        "Stripe",
      ]);
      expect(JSON.parse(JSON.stringify(exported))).toEqual(exported);
    });

    it("erases the profile, every application and the change log", () => {
      replaceProfile(you, resume("Alice"));
      createApplication(you, { company: "Stripe", role: "Engineer" });

      const file = you.db.location() as string;
      const onDisk = () =>
        [file, `${file}-journal`].map((name) => readFileSync(name).includes("Stripe"));
      expect(onDisk()).toEqual([true, false]);
      expect(eraseEverything(you.db)).toEqual({ applications: 1 });
      // Gone from the disk too, while the database is still open, not only from the tables.
      expect(onDisk()).toEqual([false, false]);
      expect(getProfile(you).updatedAt).toBeNull();
      expect(listApplications(you)).toEqual([]);
      expect(listChanges(you)).toEqual([]);
    });
  });

  it("refuses unknown ids", () => {
    const notFound = { code: "not_found" };
    expect(() => getApplication(you, "nope")).toThrow(expect.objectContaining(notFound));
    expect(() => updateApplication(you, "nope", { notes: "x" })).toThrow(
      expect.objectContaining(notFound)
    );
    expect(() => deleteApplication(you, "nope")).toThrow(expect.objectContaining(notFound));
    expect(() => undoChange(you, "nope")).toThrow(expect.objectContaining(notFound));
  });
});
