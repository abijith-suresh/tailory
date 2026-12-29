import { describe, expect, it } from "vitest";

import { sampleApplication, sampleProfile } from "../test/support.ts";
import { RESUME_SECTION_KEYS } from "../types/application.ts";
import {
  ApplicationStatusError,
  createApplication,
  isApplicationOutcome,
  isApplicationStatus,
  moveApplication,
  normalizeApplication,
  normalizePageTarget,
} from "./application.ts";

const NOW = new Date("2026-11-20T10:00:00.000Z");
const LATER = new Date("2026-11-27T10:00:00.000Z");

describe("createApplication", () => {
  it("starts a draft that keeps the whole profile", () => {
    const application = createApplication(
      {
        company: " Acme ",
        role: " Staff designer ",
        postingUrl: "https://acme.example/jobs/1",
        jobDescription: "  ",
      },
      NOW
    );

    expect(application).toEqual({
      id: expect.any(String),
      company: "Acme",
      role: "Staff designer",
      postingUrl: "https://acme.example/jobs/1",
      jobDescription: null,
      status: "drafting",
      outcome: null,
      offer: false,
      archived: false,
      createdAt: "2026-11-20T10:00:00.000Z",
      statusChangedAt: "2026-11-20T10:00:00.000Z",
      appliedAt: null,
      closedAt: null,
      nextStep: null,
      sent: null,
      notes: "",
      excluded: [],
      rewordings: [],
      sectionOrder: [...RESUME_SECTION_KEYS],
      templateId: "modern",
      pageTarget: null,
      autoFit: true,
    });
  });

  it("starts from the profile's section order", () => {
    const application = createApplication({
      company: "Acme",
      role: "Designer",
      sectionOrder: ["skills", "work"],
    });
    expect(application.sectionOrder.slice(0, 3)).toEqual(["summary", "skills", "work"]);
    expect(application.sectionOrder).toHaveLength(RESUME_SECTION_KEYS.length);
  });

  it("takes a template and a page target the user picked", () => {
    const application = createApplication(
      { company: "Acme", role: "Designer", templateId: "minimal", pageTarget: 2 },
      NOW
    );

    expect(application).toMatchObject({ templateId: "minimal", pageTarget: 2 });
  });

  it("gives each application its own id", () => {
    const details = { company: "Acme", role: "Designer" };
    expect(createApplication(details).id).not.toBe(createApplication(details).id);
  });
});

describe("moveApplication", () => {
  it("records when it was applied, once, and when the status last changed", () => {
    const applied = moveApplication(sampleApplication(), { status: "applied" }, NOW);
    const interviewing = moveApplication(applied, { status: "interviewing" }, LATER);

    expect(applied).toMatchObject({
      status: "applied",
      appliedAt: "2026-11-20T00:00:00.000Z",
      statusChangedAt: NOW.toISOString(),
    });
    expect(interviewing).toMatchObject({
      status: "interviewing",
      appliedAt: "2026-11-20T00:00:00.000Z",
      closedAt: null,
      outcome: null,
      statusChangedAt: LATER.toISOString(),
    });
  });

  it("leaves the applied date empty while drafting, and clears it on going back there", () => {
    expect(moveApplication(sampleApplication(), { status: "drafting" }, NOW).appliedAt).toBeNull();
    const applied = moveApplication(sampleApplication(), { status: "applied" }, NOW);
    const again = moveApplication(applied, { status: "drafting" }, LATER);
    expect(again.appliedAt).toBeNull();
    expect(moveApplication(again, { status: "applied" }, LATER).appliedAt).toBe(
      "2026-11-27T00:00:00.000Z"
    );
  });

  it("records the person's day, whatever the clock's is", () => {
    const applied = moveApplication(sampleApplication(), { status: "applied" }, NOW, "2026-11-21");
    expect(applied.appliedAt).toBe("2026-11-21T00:00:00.000Z");
    // Closed from a computer a day behind: not before it was applied for.
    const closed = moveApplication(
      applied,
      { status: "closed", outcome: "rejected" },
      NOW,
      "2026-11-20"
    );
    expect(closed.closedAt).toBe("2026-11-21T00:00:00.000Z");
  });

  it("leaves a date empty that was cleared, until the move that sets it happens again", () => {
    const applied = moveApplication(sampleApplication(), { status: "applied" }, NOW);
    const undated = { ...applied, appliedAt: null };
    expect(moveApplication(undated, { status: "interviewing" }, LATER).appliedAt).toBeNull();
    const closed = moveApplication(undated, { status: "closed", outcome: "rejected" }, LATER);
    expect(closed.closedAt).toBe("2026-11-27T00:00:00.000Z");
    const cleared = { ...closed, closedAt: null };
    expect(moveApplication(cleared, { outcome: "withdrawn" }, LATER).closedAt).toBeNull();
  });

  it("clears the next step on closing, and at no other move", () => {
    const nextStep = { text: "Interview", at: "2026-12-01T00:00:00.000Z" };
    const drafting = { ...sampleApplication(), nextStep };
    const applied = moveApplication(drafting, { status: "applied" }, NOW);
    expect(applied.nextStep).toEqual(nextStep);
    const back = moveApplication(applied, { status: "drafting" }, LATER);
    expect(back.nextStep).toEqual(nextStep);
    const closed = moveApplication(applied, { status: "closed", outcome: "rejected" }, LATER);
    expect(closed.nextStep).toBeNull();
  });

  it("needs an outcome to close", () => {
    expect(() => moveApplication(sampleApplication(), { status: "closed" }, NOW)).toThrow(
      ApplicationStatusError
    );
  });

  it("records when it closed and how, and clears both when it reopens", () => {
    const rejected = moveApplication(
      sampleApplication(),
      { status: "closed", outcome: "rejected" },
      NOW
    );
    const withdrawn = moveApplication(rejected, { outcome: "withdrawn" }, LATER);
    const reopened = moveApplication(withdrawn, { status: "interviewing" }, LATER);

    expect(rejected).toMatchObject({
      status: "closed",
      outcome: "rejected",
      closedAt: "2026-11-20T00:00:00.000Z",
      appliedAt: "2026-11-20T00:00:00.000Z",
    });
    // A new outcome keeps the closing date but counts as a move.
    expect(withdrawn).toMatchObject({
      outcome: "withdrawn",
      closedAt: "2026-11-20T00:00:00.000Z",
      statusChangedAt: LATER.toISOString(),
    });
    expect(reopened).toMatchObject({ closedAt: null, outcome: null });
  });

  it("refuses an outcome on an open application, and an offer on one not interviewing", () => {
    for (const move of [
      { status: "applied", outcome: "accepted" },
      { outcome: "rejected" },
      { offer: true },
      { status: "closed", outcome: "accepted", offer: true },
    ] as const) {
      expect(() => moveApplication(sampleApplication(), move, NOW)).toThrow(ApplicationStatusError);
    }
  });

  it("flags an offer while interviewing, and drops the flag on closing", () => {
    const interviewing = moveApplication(sampleApplication(), { status: "interviewing" }, NOW);
    const offer = moveApplication(interviewing, { offer: true }, LATER);
    const accepted = moveApplication(offer, { status: "closed", outcome: "accepted" }, LATER);

    expect(offer).toMatchObject({ status: "interviewing", offer: true, closedAt: null });
    // The flag alone is not a move between columns.
    expect(offer.statusChangedAt).toBe(NOW.toISOString());
    expect(accepted).toMatchObject({ offer: false, outcome: "accepted" });
    expect(moveApplication(offer, { status: "applied" }, LATER).offer).toBe(false);
  });

  it("does not count a move to the same place as a change", () => {
    const applied = moveApplication(sampleApplication(), { status: "applied" }, NOW);
    expect(moveApplication(applied, { status: "applied" }, LATER).statusChangedAt).toBe(
      NOW.toISOString()
    );
  });
});

describe("normalizeApplication", () => {
  it("keeps a valid application as it is", () => {
    const application = sampleApplication({
      excluded: ["work-b", "bullet-a1"],
      rewordings: [
        { itemId: "work-a", field: "position", text: "Lead", baseText: "Senior designer" },
      ],
    });

    expect(normalizeApplication(application, sampleProfile())).toEqual(application);
  });

  it("keeps references to items the profile doesn't have, once each", () => {
    const normalized = normalizeApplication(
      sampleApplication({
        excluded: ["work-a", "gone", "work-a"],
        rewordings: [
          { itemId: "gone", field: "text", text: "x", baseText: "y" },
          { itemId: "bullet-a1", field: "text", text: "First", baseText: "Redesigned scheduling" },
          { itemId: "bullet-a1", field: "text", text: "Second", baseText: "Redesigned scheduling" },
        ],
      }),
      sampleProfile()
    );

    expect(normalized.excluded).toEqual(["work-a", "gone"]);
    expect(normalized.rewordings).toEqual([
      { itemId: "gone", field: "text", text: "x", baseText: "y" },
      { itemId: "bullet-a1", field: "text", text: "Second", baseText: "Redesigned scheduling" },
    ]);
  });

  it("takes the profile's text as the base of a rewording without one", () => {
    const normalized = normalizeApplication(
      {
        rewordings: [{ itemId: "work-a", field: "position", text: "Lead" }, "junk", { itemId: 1 }],
      },
      sampleProfile()
    );

    expect(normalized.rewordings).toEqual([
      { itemId: "work-a", field: "position", text: "Lead", baseText: "Senior designer" },
    ]);
  });

  it("fills defaults for anything missing or of the wrong type", () => {
    const normalized = normalizeApplication(
      {
        id: " ",
        company: 3,
        status: "won",
        archived: "yes",
        createdAt: "not a date",
        appliedAt: "2026-11-02",
        notes: null,
        sectionOrder: ["skills", "nope"],
        templateId: "fancy",
        pageTarget: 1.5,
        autoFit: "no",
      },
      sampleProfile()
    );

    expect(normalized).toMatchObject({
      id: expect.any(String),
      company: "",
      role: "",
      postingUrl: null,
      jobDescription: null,
      status: "drafting",
      archived: false,
      createdAt: expect.any(String),
      appliedAt: "2026-11-02T00:00:00.000Z",
      closedAt: null,
      notes: "",
      excluded: [],
      rewordings: [],
      templateId: "modern",
      pageTarget: null,
      autoFit: true,
    });
    expect(normalized.id).not.toBe("");
    expect(Number.isNaN(Date.parse(normalized.createdAt))).toBe(false);
    expect(normalized.sectionOrder.slice(0, 2)).toEqual(["summary", "skills"]);
    expect(normalized.sectionOrder).toHaveLength(RESUME_SECTION_KEYS.length);
    expect(normalizeApplication(null, sampleProfile()).status).toBe("drafting");
  });

  it("keeps a next step on one line with its day, and none without a text or once closed", () => {
    const stepOf = (nextStep: unknown, status = "applied") =>
      normalizeApplication({ status, nextStep }, sampleProfile()).nextStep;
    expect(stepOf({ text: " Send\n the task ", at: "2026-12-01" })).toEqual({
      text: "Send the task",
      at: "2026-12-01T00:00:00.000Z",
    });
    expect(stepOf({ text: "Call", at: "soon" })).toEqual({ text: "Call", at: null });
    for (const none of [undefined, null, "Call", {}, { text: " ", at: "2026-12-01" }]) {
      expect(stepOf(none)).toBeNull();
    }
    expect(stepOf({ text: "Call", at: null }, "closed")).toBeNull();
  });

  it("gives a closed application an outcome, and an open one none", () => {
    const profile = sampleProfile();
    expect(normalizeApplication({ status: "closed" }, profile)).toMatchObject({
      outcome: "withdrawn",
      offer: false,
    });
    expect(
      normalizeApplication({ status: "closed", outcome: "accepted", offer: true }, profile)
    ).toMatchObject({ outcome: "accepted", offer: false });
    expect(
      normalizeApplication({ status: "interviewing", outcome: "accepted", offer: true }, profile)
    ).toMatchObject({ outcome: null, offer: true });
  });

  it("dates the last status change from creation when it has none", () => {
    const normalized = normalizeApplication(
      { createdAt: "2026-11-02T00:00:00.000Z" },
      sampleProfile()
    );
    expect(normalized.statusChangedAt).toBe("2026-11-02T00:00:00.000Z");
  });

  it("only turns tightening off when told to", () => {
    expect(normalizeApplication({ autoFit: false }, sampleProfile()).autoFit).toBe(false);
  });
});

describe("helpers", () => {
  it("accepts whole page counts from one up", () => {
    expect(normalizePageTarget(1)).toBe(1);
    expect(normalizePageTarget(3)).toBe(3);
    expect(normalizePageTarget(0)).toBeNull();
    expect(normalizePageTarget("2")).toBeNull();
  });

  it("knows the statuses and outcomes", () => {
    expect(isApplicationStatus("closed")).toBe(true);
    expect(isApplicationStatus("offer")).toBe(false);
    expect(isApplicationOutcome("declined")).toBe(true);
    expect(isApplicationOutcome("closed")).toBe(false);
  });
});
