import { readFileSync } from "node:fs";
import { EMPTY_RESUME, type ResumeSchema } from "@tailory/core";
import { beforeEach, describe, expect, it } from "vitest";

import { freshDatabase } from "../testing/database";
import {
  type Actor,
  countPendingChanges,
  createApplication,
  type DataContext,
  deleteApplication,
  eraseEverything,
  exportEverything,
  getApplication,
  getProfile,
  keepAllChanges,
  keepChange,
  listApplications,
  listChanges,
  listPendingChanges,
  reopenChanges,
  replaceProfile,
  reviseLines,
  undoAllChanges,
  undoAllLines,
  undoChange,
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
        before: null,
        undoes: null,
      });
      expect(change?.after).toEqual(saved.resume);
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

      const undo = undoChange(you, second?.id as string);
      expect(undo).toMatchObject({ undoes: second?.id, summary: "Undid: Replaced the profile" });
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
        before: null,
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

    it("starts from the profile's section order, and keeps its own after", () => {
      replaceProfile(you, {
        ...resume("Alice"),
        sectionOrder: ["skills", "education", "work"],
      });
      const created = createApplication(you, { company: "Stripe", role: "Engineer" });
      expect(created.sectionOrder.slice(0, 3)).toEqual(["skills", "education", "work"]);

      updateProfile(you, (current) => ({ ...current, sectionOrder: ["work"] }));
      expect(getApplication(you, created.id).sectionOrder[0]).toBe("skills");
      const later = createApplication(you, { company: "Linear", role: "Engineer" });
      expect(later.sectionOrder[0]).toBe("work");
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
      expect(deleted).toMatchObject({ summary: "Deleted Stripe, Engineer", after: null });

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

      const undo = undoChange({ ...you, actor: agent }, update?.id as string);
      expect(undo.actor).toEqual({ kind: "agent", client: "claude-code" });
      expect(getApplication(you, created.id).notes).toBe("");

      undoChange(you, undo.id);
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
      expect(imported.resume.sectionOrder?.[0]).toBe("skills");
    });
  });

  describe("reviewing the agent's changes", () => {
    const asAgent = () => ({ ...you, actor: agent });

    /** A profile with one job of three bullets, and an application for it. */
    const setUp = () => {
      const saved = replaceProfile(you, resume("Alice", ["One", "Two", "Three"]));
      const job = saved.resume.work?.[0];
      const [b1, b2, b3] = (job?.highlights ?? []).map((bullet) => bullet.id);
      const created = createApplication(you, { company: "Stripe", role: "Engineer" });
      return { id: created.id, jobId: job?.id as string, b1, b2, b3 } as {
        id: string;
        jobId: string;
        b1: string;
        b2: string;
        b3: string;
      };
    };

    it("keeps the user's own changes at once, and holds the agent's", () => {
      const { id } = setUp();
      updateApplication(asAgent(), id, { notes: "From the agent" });
      const [byAgent, byUser] = listChanges(you, { kind: "application", id });
      expect(byUser).toMatchObject({
        review: "kept",
        reviewer: { kind: "user" },
        reviewedAt: byUser?.createdAt,
      });
      expect(byAgent).toMatchObject({ review: "pending", reviewer: null, reviewedAt: null });
      expect(listChanges(you, undefined, { review: "pending" })).toHaveLength(1);
    });

    it("draws each pending change on the page: reworded lines and left-out items", () => {
      const { id, jobId, b1, b2 } = setUp();
      updateApplication(asAgent(), id, {
        excluded: [b2, "contact:phone"],
        rewordings: [{ itemId: b1, field: "text", text: "Uno", baseText: "One" }],
      });
      updateApplication(asAgent(), id, { excluded: [b2, "contact:phone", b1] });

      const [second, first] = listPendingChanges(you, id);
      expect(first).toMatchObject({
        client: "claude-code",
        created: false,
        reworded: [{ itemId: b1, field: "text", oldText: "One", newText: "Uno" }],
        leftOut: [
          { id: b2, section: "work", afterId: b1 },
          { id: "contact:phone", section: "basics", afterId: "contact:email" },
        ],
        putBack: [],
      });
      // The first bullet sits right after its entry.
      expect(second?.leftOut).toEqual([{ id: b1, section: "work", afterId: jobId }]);
      expect(countPendingChanges(you)).toEqual({ [id]: 2 });
    });

    it("keeps one change, then all of them", () => {
      const { id, b1, b2 } = setUp();
      updateApplication(asAgent(), id, { excluded: [b1] });
      updateApplication(asAgent(), id, { excluded: [b1, b2] });
      const [newer, older] = listPendingChanges(you, id);

      const kept = keepChange(you, older?.id as string);
      expect(kept).toMatchObject({ review: "kept", reviewer: { kind: "user" } });
      expect(kept.reviewedAt).toEqual(expect.any(String));
      expect(listPendingChanges(you, id).map((change) => change.id)).toEqual([newer?.id]);
      // Keeping a kept change does nothing.
      expect(keepChange(you, older?.id as string).reviewedAt).toBe(kept.reviewedAt);

      expect(keepAllChanges(you, { kind: "application", id })).toBe(1);
      expect(listPendingChanges(you, id)).toEqual([]);
      expect(getApplication(you, id).excluded).toEqual([b1, b2]);
    });

    it("undoes one change and marks it undone; an undone change can't be kept", () => {
      const { id, b1 } = setUp();
      updateApplication(asAgent(), id, { excluded: [b1] });
      const [pending] = listPendingChanges(you, id);

      const undo = undoChange(you, pending?.id as string);
      expect(undo).toMatchObject({ undoes: pending?.id, review: "kept" });
      expect(getApplication(you, id).excluded).toEqual([]);
      const [, original] = listChanges(you, { kind: "application", id });
      expect(original).toMatchObject({ review: "undone", reviewer: { kind: "user" } });
      expect(() => keepChange(you, pending?.id as string)).toThrow(
        expect.objectContaining({
          code: "conflict",
        })
      );
    });

    it("undoes all pending changes newest first, or none when one is in the way", () => {
      const { id, b1, b2 } = setUp();
      updateApplication(asAgent(), id, { excluded: [b1] });
      updateApplication(asAgent(), id, { excluded: [b1, b2] });
      const undone = undoAllChanges(you, { kind: "application", id });
      expect(undone.map((change) => change.summary)).toEqual([
        expect.stringMatching(/^Undid: /),
        expect.stringMatching(/^Undid: /),
      ]);
      expect(getApplication(you, id).excluded).toEqual([]);
      expect(listPendingChanges(you, id)).toEqual([]);

      // The user's own edit after the agent's is in the way: nothing is undone.
      updateApplication(asAgent(), id, { excluded: [b1] });
      updateApplication(you, id, { notes: "Mine" });
      expect(() => undoAllChanges(you, { kind: "application", id })).toThrow(
        expect.objectContaining({
          code: "conflict",
        })
      );
      expect(getApplication(you, id)).toMatchObject({ excluded: [b1], notes: "Mine" });
      expect(listPendingChanges(you, id)).toHaveLength(1);
    });

    it("counts the user's edit of every line a change touched as reviewing it", () => {
      const { id, b1, b2 } = setUp();
      updateApplication(asAgent(), id, {
        excluded: [b2],
        rewordings: [{ itemId: b1, field: "text", text: "Uno", baseText: "One" }],
      });
      updateApplication(asAgent(), id, { notes: "Agent notes" });

      // Rewording one of the lines again: the change still shows the other.
      updateApplication(you, id, {
        rewordings: [{ itemId: b1, field: "text", text: "Mine", baseText: "One" }],
      });
      const [, partly] = listPendingChanges(you, id);
      expect(partly).toMatchObject({ reworded: [], leftOut: [{ id: b2 }] });

      // Putting the left-out line back too: the change is reviewed. The notes change is not.
      updateApplication(you, id, { excluded: [] });
      const pending = listPendingChanges(you, id);
      expect(pending.map((change) => change.summary)).toEqual([
        "Changed the notes of Stripe, Engineer",
      ]);
      const reviewed = listChanges(you, { kind: "application", id }).find(
        (change) => change.id === partly?.id
      );
      expect(reviewed).toMatchObject({ review: "kept", reviewer: { kind: "user" } });
    });

    it("undoes one line of a change, past later edits, and redoes it", () => {
      const { id, b1, b2 } = setUp();
      updateApplication(asAgent(), id, {
        excluded: [b2],
        rewordings: [{ itemId: b1, field: "text", text: "Uno", baseText: "One" }],
      });
      // A later edit of the user's would stop an undo of the whole change.
      updateApplication(you, id, { notes: "Mine" });
      const [change] = listPendingChanges(you, id);
      const changeId = change?.id as string;

      const reword = { changeId, kind: "reword", itemId: b1, field: "text" } as const;
      reviseLines(you, id, [reword], "undo");
      expect(getApplication(you, id)).toMatchObject({
        rewordings: [],
        excluded: [b2],
        notes: "Mine",
      });
      // The change still shows its other line, so it waits.
      const [still] = listPendingChanges(you, id);
      expect(still).toMatchObject({ id: changeId, reworded: [], leftOut: [{ id: b2 }] });

      reviseLines(you, id, [{ changeId, kind: "leave-out", id: b2 }], "undo");
      expect(listPendingChanges(you, id)).toEqual([]);
      const undone = listChanges(you, { kind: "application", id }).find(
        (entry) => entry.id === changeId
      );
      expect(undone).toMatchObject({ review: "undone", reviewer: { kind: "user" } });

      // Redo puts the line back as the change had it, and the change waits again.
      reviseLines(you, id, [reword], "redo");
      expect(getApplication(you, id).rewordings).toEqual([
        expect.objectContaining({ itemId: b1, text: "Uno" }),
      ]);
      expect(listPendingChanges(you, id).map((entry) => entry.id)).toEqual([changeId]);
    });

    it("refuses to undo a line that reads differently since, and says what it reads", () => {
      const { id, b1 } = setUp();
      updateApplication(asAgent(), id, {
        rewordings: [{ itemId: b1, field: "text", text: "Uno", baseText: "One" }],
      });
      const [first] = listPendingChanges(you, id);
      updateApplication(asAgent(), id, {
        rewordings: [{ itemId: b1, field: "text", text: "Ein", baseText: "One" }],
      });
      expect(() =>
        reviseLines(
          you,
          id,
          [{ changeId: first?.id as string, kind: "reword", itemId: b1, field: "text" }],
          "undo"
        )
      ).toThrow(
        expect.objectContaining({ code: "conflict", message: expect.stringContaining("“Ein”") })
      );
    });

    it("undoes every line on the page at once and keeps the agent's new application", () => {
      const created = createApplication(asAgent(), { company: "Stripe", role: "Engineer" });
      const saved = replaceProfile(you, resume("Alice", ["One", "Two"]));
      const [b1, b2] = (saved.resume.work?.[0]?.highlights ?? []).map((bullet) => bullet.id);
      const id = created.id;
      updateApplication(asAgent(), id, {
        rewordings: [{ itemId: b1 as string, field: "text", text: "Uno", baseText: "One" }],
      });
      updateApplication(you, id, { notes: "Mine" });
      // Two changes to one line: undone back past both.
      updateApplication(asAgent(), id, {
        excluded: [b2 as string],
        rewordings: [{ itemId: b1 as string, field: "text", text: "Ein", baseText: "One" }],
      });

      const lines = undoAllLines(you, id);
      expect(lines).toHaveLength(3);
      expect(getApplication(you, id)).toMatchObject({
        rewordings: [],
        excluded: [],
        notes: "Mine",
      });
      expect(listPendingChanges(you, id)).toEqual([]);

      // Redo, oldest first, brings back what the agent left.
      reviseLines(you, id, [...lines].reverse(), "redo");
      expect(getApplication(you, id)).toMatchObject({
        excluded: [b2],
        rewordings: [expect.objectContaining({ text: "Ein" })],
      });
    });

    it("takes back a Keep", () => {
      const { id, b1 } = setUp();
      updateApplication(asAgent(), id, { excluded: [b1] });
      const [change] = listPendingChanges(you, id);
      keepAllChanges(you, { kind: "application", id });
      reopenChanges(you, id, [change?.id as string]);
      expect(listPendingChanges(you, id).map((entry) => entry.id)).toEqual([change?.id]);
    });

    it("lists an agent's new application as created", () => {
      const created = createApplication(asAgent(), { company: "Stripe", role: "Engineer" });
      expect(listPendingChanges(you, created.id)).toEqual([
        expect.objectContaining({ created: true, reworded: [], leftOut: [] }),
      ]);
      expect(() => listPendingChanges(you, "no-such-application")).toThrow(
        expect.objectContaining({
          code: "not_found",
        })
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
        version: 1,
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
