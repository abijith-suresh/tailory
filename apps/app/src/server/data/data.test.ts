import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { EMPTY_RESUME, type ResumeSchema } from "@tailory/core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { type Database, openDatabase } from "../db";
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
  let database: Database;
  let dataDir: string;
  let you: DataContext;

  beforeAll(async () => {
    dataDir = mkdtempSync(path.join(tmpdir(), "tailory-data-"));
    database = await openDatabase(dataDir);
  });

  afterAll(async () => {
    await database.close();
    rmSync(dataDir, { recursive: true, force: true });
  });

  beforeEach(async () => {
    await eraseEverything(database.db);
    you = { db: database.db, actor: user };
  });

  describe("the profile", () => {
    it("is empty before the first write", async () => {
      const profile = await getProfile(you);
      expect(profile.updatedAt).toBeNull();
      expect(profile.resume.basics.name).toBe("");
      expect(profile.resume.work).toEqual([]);
      expect(await listChanges(you)).toEqual([]);
    });

    it("normalizes what it stores and logs the change with its actor", async () => {
      const { changed, ...saved } = await replaceProfile(
        { ...you, actor: agent },
        resume("  Alice  ", ["Built it"])
      );
      expect(changed).toBe(true);
      expect(saved.resume.basics.name).toBe("Alice");
      const bullet = saved.resume.work?.[0]?.highlights?.[0];
      expect(bullet?.id).toMatch(/^[0-9a-f-]{36}$/);

      expect(await getProfile(you)).toEqual(saved);
      const [change] = await listChanges(you, { kind: "profile" });
      expect(change).toMatchObject({
        target: { kind: "profile" },
        actor: { kind: "agent", client: "claude-code" },
        summary: "Replaced the profile",
        before: null,
        undoes: null,
      });
      expect(change?.after).toEqual(saved.resume);
    });

    it("changes through an update function, and logs nothing when nothing changes", async () => {
      await replaceProfile(you, resume("Alice"));
      const updated = await updateProfile(
        you,
        (current) => ({ ...current, basics: { ...current.basics, label: "Engineer" } }),
        "Set the headline"
      );
      expect(updated.resume.basics.label).toBe("Engineer");
      await updateProfile(you, (current) => current);
      expect((await listChanges(you)).map((change) => change.summary)).toEqual([
        "Set the headline",
        "Replaced the profile",
      ]);
    });

    it("writes and logs nothing when the update throws", async () => {
      await expect(
        updateProfile(you, () => {
          throw new Error("no");
        })
      ).rejects.toThrow("no");
      expect((await getProfile(you)).updatedAt).toBeNull();
      expect(await listChanges(you)).toEqual([]);
    });

    it("undoes back to the earlier profile, then to none", async () => {
      await replaceProfile(you, resume("Alice"));
      await replaceProfile(you, resume("Alice Smith"));
      const [second, first] = await listChanges(you);

      const undo = await undoChange(you, second?.id as string);
      expect(undo).toMatchObject({ undoes: second?.id, summary: "Undid: Replaced the profile" });
      expect((await getProfile(you)).resume.basics.name).toBe("Alice");

      await undoChange(you, first?.id as string);
      expect(await getProfile(you)).toMatchObject({ updatedAt: null });
      expect((await getProfile(you)).resume.basics.name).toBe("");
    });
  });

  describe("applications", () => {
    it("creates one drafting, and logs it", async () => {
      const created = await createApplication(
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
      expect(await getApplication(you, created.id)).toEqual(created);
      const [change] = await listChanges(you, { kind: "application", id: created.id });
      expect(change).toMatchObject({
        summary: "Created Stripe, Engineer",
        actor: { kind: "agent", client: "claude-code" },
        before: null,
      });
    });

    it("lists by status, archived, and text in the company or role", async () => {
      const stripe = await createApplication(you, { company: "Stripe", role: "Engineer" });
      const linear = await createApplication(you, { company: "Linear", role: "Designer" });
      const odd = await createApplication(you, { company: "100% Co", role: "Ops_Lead" });
      await updateApplication(you, linear.id, { status: "applied" });
      await updateApplication(you, odd.id, { archived: true });

      const ids = async (filter: Parameters<typeof listApplications>[1]) =>
        (await listApplications(you, filter)).map((application) => application.id).sort();

      expect(await ids({})).toEqual([stripe.id, linear.id, odd.id].sort());
      expect(await ids({ status: "applied" })).toEqual([linear.id]);
      expect(await ids({ status: ["drafting", "applied"], archived: false })).toEqual(
        [stripe.id, linear.id].sort()
      );
      expect(await ids({ status: [] })).toEqual([]);
      expect(await ids({ archived: true })).toEqual([odd.id]);
      expect(await ids({ search: "strip" })).toEqual([stripe.id]);
      expect(await ids({ search: "DESIGN" })).toEqual([linear.id]);
      expect(await ids({ search: "%" })).toEqual([odd.id]);
      expect(await ids({ search: "o_s" })).toEqual([]);
      expect(await ids({ search: "s%l" })).toEqual([]);
      expect(await ids({ search: "s_lead" })).toEqual([odd.id]);
      expect((await listApplications(you))[0]?.id).toBe(odd.id);
    });

    it("moves the status and keeps the dates in step", async () => {
      const created = await createApplication(you, { company: "Stripe", role: "Engineer" });
      const applied = await updateApplication(you, created.id, { status: "applied" });
      expect(applied.appliedAt).not.toBeNull();
      expect(applied.closedAt).toBeNull();
      expect(applied.statusChangedAt > created.statusChangedAt).toBe(true);
      const rejected = await updateApplication(you, created.id, {
        status: "closed",
        outcome: "rejected",
      });
      expect(rejected).toMatchObject({ status: "closed", outcome: "rejected", offer: false });
      expect(rejected.appliedAt).toBe(applied.appliedAt);
      expect(rejected.closedAt).not.toBeNull();
      expect((await listChanges(you)).slice(0, 2).map((change) => change.summary)).toEqual([
        "Moved Stripe, Engineer to closed (rejected)",
        "Moved Stripe, Engineer to applied",
      ]);
      const reopened = await updateApplication(you, created.id, { status: "interviewing" });
      expect(reopened).toMatchObject({ outcome: null, closedAt: null });
    });

    it("refuses to close without an outcome, and changes nothing", async () => {
      const created = await createApplication(you, { company: "Stripe", role: "Engineer" });
      await expect(updateApplication(you, created.id, { status: "closed" })).rejects.toMatchObject({
        code: "invalid",
        message: expect.stringContaining("outcome"),
      });
      expect((await getApplication(you, created.id)).status).toBe("drafting");
      expect(await listChanges(you)).toHaveLength(1);
    });

    it("flags an offer without moving the status", async () => {
      const created = await createApplication(you, { company: "Stripe", role: "Engineer" });
      const interviewing = await updateApplication(you, created.id, { status: "interviewing" });
      const offer = await updateApplication(you, created.id, { offer: true });
      expect(offer).toMatchObject({ status: "interviewing", offer: true });
      expect(offer.statusChangedAt).toBe(interviewing.statusChangedAt);
      expect((await listChanges(you))[0]?.summary).toBe("Marked an offer from Stripe, Engineer");
      const declined = await updateApplication(you, created.id, {
        status: "closed",
        outcome: "declined",
      });
      expect(declined).toMatchObject({ offer: false, outcome: "declined" });
    });

    it("starts from the profile's section order, and keeps its own after", async () => {
      await replaceProfile(you, {
        ...resume("Alice"),
        sectionOrder: ["skills", "education", "work"],
      });
      const created = await createApplication(you, { company: "Stripe", role: "Engineer" });
      expect(created.sectionOrder.slice(0, 3)).toEqual(["skills", "education", "work"]);

      await updateProfile(you, (current) => ({ ...current, sectionOrder: ["work"] }));
      expect((await getApplication(you, created.id)).sectionOrder[0]).toBe("skills");
      const later = await createApplication(you, { company: "Linear", role: "Engineer" });
      expect(later.sectionOrder[0]).toBe("work");
    });

    it("changes job fields, notes, archive and tailoring, normalized against the profile", async () => {
      const profile = await replaceProfile(you, resume("Alice", ["Built it"]));
      const bulletId = profile.resume.work?.[0]?.highlights?.[0]?.id as string;
      const created = await createApplication(you, { company: "Stripe", role: "Engineer" });

      const updated = await updateApplication(you, created.id, {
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
      expect((await listChanges(you))[0]?.summary).toBe(
        "Changed the role, notes, left-out items, wording, template, page target of Stripe, Staff Engineer"
      );

      await updateApplication(you, created.id, { archived: true });
      expect((await listChanges(you))[0]?.summary).toBe("Archived Stripe, Staff Engineer");
    });

    it("logs nothing for an update that changes nothing", async () => {
      const created = await createApplication(you, { company: "Stripe", role: "Engineer" });
      await updateApplication(you, created.id, { company: "Stripe", status: "drafting" });
      expect(await listChanges(you)).toHaveLength(1);
    });

    it("deletes one, and undoing the delete brings it back", async () => {
      const created = await createApplication(you, { company: "Stripe", role: "Engineer" });
      await deleteApplication(you, created.id);
      await expect(getApplication(you, created.id)).rejects.toMatchObject({
        code: "not_found",
      });
      const [deleted] = await listChanges(you, { kind: "application", id: created.id });
      expect(deleted).toMatchObject({ summary: "Deleted Stripe, Engineer", after: null });

      await undoChange(you, deleted?.id as string);
      expect(await getApplication(you, created.id)).toMatchObject({
        id: created.id,
        company: "Stripe",
        createdAt: created.createdAt,
      });
    });

    it("undoes an update, undoes the undo, and undoes a create", async () => {
      const created = await createApplication(you, { company: "Stripe", role: "Engineer" });
      await updateApplication(you, created.id, { notes: "First call went well" });
      const [update, create] = await listChanges(you);

      const undo = await undoChange({ ...you, actor: agent }, update?.id as string);
      expect(undo.actor).toEqual({ kind: "agent", client: "claude-code" });
      expect((await getApplication(you, created.id)).notes).toBe("");

      await undoChange(you, undo.id);
      expect((await getApplication(you, created.id)).notes).toBe("First call went well");

      // The create can't be undone while later changes are in place.
      await expect(undoChange(you, create?.id as string)).rejects.toMatchObject({
        code: "conflict",
      });
      await updateApplication(you, created.id, { notes: "" });
      await undoChange(you, create?.id as string);
      expect(await listApplications(you)).toEqual([]);
    });

    it("refuses to undo a change something later changed again", async () => {
      const created = await createApplication(you, { company: "Stripe", role: "Engineer" });
      await updateApplication(you, created.id, { notes: "One" });
      const [first] = await listChanges(you);
      await updateApplication(you, created.id, { notes: "Two" });
      await expect(undoChange(you, first?.id as string)).rejects.toMatchObject({
        code: "conflict",
      });
      expect((await getApplication(you, created.id)).notes).toBe("Two");
    });
  });

  describe("the profile model", () => {
    it("names links by their site and gives each an id", async () => {
      const saved = await replaceProfile(you, {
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
      const again = await updateProfile(you, (current) => ({
        ...current,
        basics: { ...current.basics, label: "Engineer" },
      }));
      expect(again.resume.basics.profiles?.map((link) => link.id)).toEqual(ids);
    });

    it("keeps volunteering, awards, certificates and languages", async () => {
      const saved = await replaceProfile(you, {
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
      const { resume: stored } = await getProfile(you);
      expect(stored).toEqual(saved.resume);
      expect(stored.volunteer?.[0]?.highlights?.[0]?.id).toMatch(/\S/);
      expect(stored.awards?.[0]).toMatchObject({ title: "Engineer of the Year", awarder: "Acme" });
      expect(stored.certificates?.[0]).toMatchObject({ name: "AWS SA", issuer: "Amazon" });
      expect(stored.languages?.[0]).toMatchObject({ language: "French", fluency: "Professional" });

      // An application can leave each of them out.
      const created = await createApplication(you, { company: "Stripe", role: "Engineer" });
      const ids = [
        stored.volunteer?.[0]?.highlights?.[0]?.id,
        stored.awards?.[0]?.id,
        stored.certificates?.[0]?.id,
        stored.languages?.[0]?.id,
      ] as string[];
      const updated = await updateApplication(you, created.id, { excluded: ids });
      expect(updated.excluded).toEqual(ids);
    });

    it("keeps its section order when an import replaces it", async () => {
      await replaceProfile(you, { ...resume("Alice"), sectionOrder: ["skills"] });
      const imported = await replaceProfile(you, resume("Alice Smith"));
      expect(imported.resume.sectionOrder?.[0]).toBe("skills");
    });
  });

  describe("reviewing the agent's changes", () => {
    const asAgent = () => ({ ...you, actor: agent });

    /** A profile with one job of three bullets, and an application for it. */
    const setUp = async () => {
      const saved = await replaceProfile(you, resume("Alice", ["One", "Two", "Three"]));
      const job = saved.resume.work?.[0];
      const [b1, b2, b3] = (job?.highlights ?? []).map((bullet) => bullet.id);
      const created = await createApplication(you, { company: "Stripe", role: "Engineer" });
      return { id: created.id, jobId: job?.id as string, b1, b2, b3 } as {
        id: string;
        jobId: string;
        b1: string;
        b2: string;
        b3: string;
      };
    };

    it("keeps the user's own changes at once, and holds the agent's", async () => {
      const { id } = await setUp();
      await updateApplication(asAgent(), id, { notes: "From the agent" });
      const [byAgent, byUser] = await listChanges(you, { kind: "application", id });
      expect(byUser).toMatchObject({
        review: "kept",
        reviewer: { kind: "user" },
        reviewedAt: byUser?.createdAt,
      });
      expect(byAgent).toMatchObject({ review: "pending", reviewer: null, reviewedAt: null });
      expect(await listChanges(you, undefined, { review: "pending" })).toHaveLength(1);
    });

    it("draws each pending change on the page: reworded lines and left-out items", async () => {
      const { id, jobId, b1, b2 } = await setUp();
      await updateApplication(asAgent(), id, {
        excluded: [b2, "contact:phone"],
        rewordings: [{ itemId: b1, field: "text", text: "Uno", baseText: "One" }],
      });
      await updateApplication(asAgent(), id, { excluded: [b2, "contact:phone", b1] });

      const [second, first] = await listPendingChanges(you, id);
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
      expect(await countPendingChanges(you)).toEqual({ [id]: 2 });
    });

    it("keeps one change, then all of them", async () => {
      const { id, b1, b2 } = await setUp();
      await updateApplication(asAgent(), id, { excluded: [b1] });
      await updateApplication(asAgent(), id, { excluded: [b1, b2] });
      const [newer, older] = await listPendingChanges(you, id);

      const kept = await keepChange(you, older?.id as string);
      expect(kept).toMatchObject({ review: "kept", reviewer: { kind: "user" } });
      expect(kept.reviewedAt).toEqual(expect.any(String));
      expect((await listPendingChanges(you, id)).map((change) => change.id)).toEqual([newer?.id]);
      // Keeping a kept change does nothing.
      expect((await keepChange(you, older?.id as string)).reviewedAt).toBe(kept.reviewedAt);

      expect(await keepAllChanges(you, { kind: "application", id })).toBe(1);
      expect(await listPendingChanges(you, id)).toEqual([]);
      expect((await getApplication(you, id)).excluded).toEqual([b1, b2]);
    });

    it("undoes one change and marks it undone; an undone change can't be kept", async () => {
      const { id, b1 } = await setUp();
      await updateApplication(asAgent(), id, { excluded: [b1] });
      const [pending] = await listPendingChanges(you, id);

      const undo = await undoChange(you, pending?.id as string);
      expect(undo).toMatchObject({ undoes: pending?.id, review: "kept" });
      expect((await getApplication(you, id)).excluded).toEqual([]);
      const [, original] = await listChanges(you, { kind: "application", id });
      expect(original).toMatchObject({ review: "undone", reviewer: { kind: "user" } });
      await expect(keepChange(you, pending?.id as string)).rejects.toMatchObject({
        code: "conflict",
      });
    });

    it("undoes all pending changes newest first, or none when one is in the way", async () => {
      const { id, b1, b2 } = await setUp();
      await updateApplication(asAgent(), id, { excluded: [b1] });
      await updateApplication(asAgent(), id, { excluded: [b1, b2] });
      const undone = await undoAllChanges(you, { kind: "application", id });
      expect(undone.map((change) => change.summary)).toEqual([
        expect.stringMatching(/^Undid: /),
        expect.stringMatching(/^Undid: /),
      ]);
      expect((await getApplication(you, id)).excluded).toEqual([]);
      expect(await listPendingChanges(you, id)).toEqual([]);

      // The user's own edit after the agent's is in the way: nothing is undone.
      await updateApplication(asAgent(), id, { excluded: [b1] });
      await updateApplication(you, id, { notes: "Mine" });
      await expect(undoAllChanges(you, { kind: "application", id })).rejects.toMatchObject({
        code: "conflict",
      });
      expect(await getApplication(you, id)).toMatchObject({ excluded: [b1], notes: "Mine" });
      expect(await listPendingChanges(you, id)).toHaveLength(1);
    });

    it("counts the user's edit of every line a change touched as reviewing it", async () => {
      const { id, b1, b2 } = await setUp();
      await updateApplication(asAgent(), id, {
        excluded: [b2],
        rewordings: [{ itemId: b1, field: "text", text: "Uno", baseText: "One" }],
      });
      await updateApplication(asAgent(), id, { notes: "Agent notes" });

      // Rewording one of the lines again: the change still shows the other.
      await updateApplication(you, id, {
        rewordings: [{ itemId: b1, field: "text", text: "Mine", baseText: "One" }],
      });
      const [, partly] = await listPendingChanges(you, id);
      expect(partly).toMatchObject({ reworded: [], leftOut: [{ id: b2 }] });

      // Putting the left-out line back too: the change is reviewed. The notes change is not.
      await updateApplication(you, id, { excluded: [] });
      const pending = await listPendingChanges(you, id);
      expect(pending.map((change) => change.summary)).toEqual([
        "Changed the notes of Stripe, Engineer",
      ]);
      const reviewed = (await listChanges(you, { kind: "application", id })).find(
        (change) => change.id === partly?.id
      );
      expect(reviewed).toMatchObject({ review: "kept", reviewer: { kind: "user" } });
    });

    it("undoes one line of a change, past later edits, and redoes it", async () => {
      const { id, b1, b2 } = await setUp();
      await updateApplication(asAgent(), id, {
        excluded: [b2],
        rewordings: [{ itemId: b1, field: "text", text: "Uno", baseText: "One" }],
      });
      // A later edit of the user's would stop an undo of the whole change.
      await updateApplication(you, id, { notes: "Mine" });
      const [change] = await listPendingChanges(you, id);
      const changeId = change?.id as string;

      const reword = { changeId, kind: "reword", itemId: b1, field: "text" } as const;
      await reviseLines(you, id, [reword], "undo");
      expect(await getApplication(you, id)).toMatchObject({
        rewordings: [],
        excluded: [b2],
        notes: "Mine",
      });
      // The change still shows its other line, so it waits.
      const [still] = await listPendingChanges(you, id);
      expect(still).toMatchObject({ id: changeId, reworded: [], leftOut: [{ id: b2 }] });

      await reviseLines(you, id, [{ changeId, kind: "leave-out", id: b2 }], "undo");
      expect(await listPendingChanges(you, id)).toEqual([]);
      const undone = (await listChanges(you, { kind: "application", id })).find(
        (entry) => entry.id === changeId
      );
      expect(undone).toMatchObject({ review: "undone", reviewer: { kind: "user" } });

      // Redo puts the line back as the change had it, and the change waits again.
      await reviseLines(you, id, [reword], "redo");
      expect((await getApplication(you, id)).rewordings).toEqual([
        expect.objectContaining({ itemId: b1, text: "Uno" }),
      ]);
      expect((await listPendingChanges(you, id)).map((entry) => entry.id)).toEqual([changeId]);
    });

    it("refuses to undo a line that reads differently since, and says what it reads", async () => {
      const { id, b1 } = await setUp();
      await updateApplication(asAgent(), id, {
        rewordings: [{ itemId: b1, field: "text", text: "Uno", baseText: "One" }],
      });
      const [first] = await listPendingChanges(you, id);
      await updateApplication(asAgent(), id, {
        rewordings: [{ itemId: b1, field: "text", text: "Ein", baseText: "One" }],
      });
      await expect(
        reviseLines(
          you,
          id,
          [{ changeId: first?.id as string, kind: "reword", itemId: b1, field: "text" }],
          "undo"
        )
      ).rejects.toMatchObject({ code: "conflict", message: expect.stringContaining("“Ein”") });
    });

    it("undoes every line on the page at once and keeps the agent's new application", async () => {
      const created = await createApplication(asAgent(), { company: "Stripe", role: "Engineer" });
      const saved = await replaceProfile(you, resume("Alice", ["One", "Two"]));
      const [b1, b2] = (saved.resume.work?.[0]?.highlights ?? []).map((bullet) => bullet.id);
      const id = created.id;
      await updateApplication(asAgent(), id, {
        rewordings: [{ itemId: b1 as string, field: "text", text: "Uno", baseText: "One" }],
      });
      await updateApplication(you, id, { notes: "Mine" });
      // Two changes to one line: undone back past both.
      await updateApplication(asAgent(), id, {
        excluded: [b2 as string],
        rewordings: [{ itemId: b1 as string, field: "text", text: "Ein", baseText: "One" }],
      });

      const lines = await undoAllLines(you, id);
      expect(lines).toHaveLength(3);
      expect(await getApplication(you, id)).toMatchObject({
        rewordings: [],
        excluded: [],
        notes: "Mine",
      });
      expect(await listPendingChanges(you, id)).toEqual([]);

      // Redo, oldest first, brings back what the agent left.
      await reviseLines(you, id, [...lines].reverse(), "redo");
      expect(await getApplication(you, id)).toMatchObject({
        excluded: [b2],
        rewordings: [expect.objectContaining({ text: "Ein" })],
      });
    });

    it("takes back a Keep", async () => {
      const { id, b1 } = await setUp();
      await updateApplication(asAgent(), id, { excluded: [b1] });
      const [change] = await listPendingChanges(you, id);
      await keepAllChanges(you, { kind: "application", id });
      await reopenChanges(you, id, [change?.id as string]);
      expect((await listPendingChanges(you, id)).map((entry) => entry.id)).toEqual([change?.id]);
    });

    it("lists an agent's new application as created", async () => {
      const created = await createApplication(asAgent(), { company: "Stripe", role: "Engineer" });
      expect(await listPendingChanges(you, created.id)).toEqual([
        expect.objectContaining({ created: true, reworded: [], leftOut: [] }),
      ]);
      await expect(listPendingChanges(you, "no-such-application")).rejects.toMatchObject({
        code: "not_found",
      });
    });
  });

  describe("export and erase", () => {
    it("exports the profile and every application, archived ones too", async () => {
      await replaceProfile(you, resume("Alice"));
      const one = await createApplication(you, { company: "Stripe", role: "Engineer" });
      await updateApplication(you, one.id, { archived: true });
      await createApplication(you, { company: "Linear", role: "Designer" });

      const exported = await exportEverything(you, new Date("2026-11-28T00:00:00.000Z"));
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

    it("erases the profile, every application and the change log", async () => {
      await replaceProfile(you, resume("Alice"));
      await createApplication(you, { company: "Stripe", role: "Engineer" });

      expect(await eraseEverything(database.db)).toEqual({ applications: 1 });
      expect((await getProfile(you)).updatedAt).toBeNull();
      expect(await listApplications(you)).toEqual([]);
      expect(await listChanges(you)).toEqual([]);
    });
  });

  it("refuses unknown ids", async () => {
    const notFound = { code: "not_found" };
    await expect(getApplication(you, "nope")).rejects.toMatchObject(notFound);
    await expect(updateApplication(you, "nope", { notes: "x" })).rejects.toMatchObject(notFound);
    await expect(deleteApplication(you, "nope")).rejects.toMatchObject(notFound);
    await expect(undoChange(you, "nope")).rejects.toMatchObject(notFound);
  });
});
