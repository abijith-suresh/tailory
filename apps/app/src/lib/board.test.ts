import { describe, expect, it } from "vitest";

import type { ApplicationRow } from "../server/pages";
import { columnsOf, fitText, matchesSearch, moveTo } from "./board";

const day = 24 * 60 * 60 * 1000;
const row = (id: string, overrides: Partial<ApplicationRow> = {}): ApplicationRow => ({
  id,
  company: `Company ${id}`,
  role: "Engineer",
  status: "drafting",
  outcome: null,
  offer: false,
  archived: false,
  statusChangedAt: new Date(Date.now() - Number(id) * day).toISOString(),
  postingUrl: null,
  appliedAt: null,
  closedAt: null,
  nextStep: null,
  updatedAt: new Date().toISOString(),
  waiting: null,
  print: id,
  ...overrides,
});

const ids = (rows: ApplicationRow[]) => rows.map((each) => each.id);

describe("the board's columns", () => {
  const rows = [
    row("3"),
    row("1"),
    row("2", { status: "applied", company: "Northwind" }),
    row("4", { status: "closed", outcome: "rejected", archived: true }),
  ];

  it("puts each card in its status, most recently moved first, archived hidden", () => {
    const columns = columnsOf(rows, { query: "", showArchived: false });
    expect(ids(columns.drafting)).toEqual(["1", "3"]);
    expect(ids(columns.applied)).toEqual(["2"]);
    expect(ids(columns.interviewing)).toEqual([]);
    expect(ids(columns.closed)).toEqual([]);
    expect(ids(columnsOf(rows, { query: "", showArchived: true }).closed)).toEqual(["4"]);
  });

  it("filters by company or role", () => {
    const columns = columnsOf(rows, { query: "north", showArchived: false });
    expect(ids([...columns.drafting, ...columns.applied])).toEqual(["2"]);
    expect(matchesSearch({ company: "Lumen", role: "Senior ENGINEER" }, " engineer ")).toBe(true);
    expect(matchesSearch({ company: "Lumen", role: "Designer" }, "engineer")).toBe(false);
  });

  it("finds an archived card by search", () => {
    const columns = columnsOf(rows, { query: "company", showArchived: false });
    expect(ids(columns.closed)).toEqual(["4"]);
  });

  it("leaves a card held over its own column where it is", () => {
    const columns = columnsOf(rows, {
      query: "",
      showArchived: false,
      preview: { id: "3", status: "drafting" },
    });
    expect(ids(columns.drafting)).toEqual(["1", "3"]);
  });

  it("shows a card being moved at the top of the column it is over, even if filtered out", () => {
    const columns = columnsOf(rows, {
      query: "zzz",
      showArchived: false,
      preview: { id: "3", status: "interviewing" },
    });
    expect(ids(columns.drafting)).toEqual([]);
    expect(ids(columns.interviewing)).toEqual(["3"]);
    const over = columnsOf(rows, {
      query: "",
      showArchived: false,
      preview: { id: "3", status: "applied" },
    });
    expect(ids(over.applied)).toEqual(["3", "2"]);
  });

  const step = (day: string | null) => ({
    nextStep: { text: "Interview", at: day && `${day}T00:00:00.000Z` },
  });
  /** As they are without a next step: 1 to 7. */
  const mixed = (status: ApplicationRow["status"]) => [
    row("1", { status }),
    row("2", { status, ...step(null) }),
    row("3", { status, ...step("2027-01-12") }),
    row("4", { status, ...step("2026-12-01") }),
    row("5", { status, ...step("2027-01-12") }),
    row("6", { status, ...step(null) }),
    row("7", { status }),
  ];
  const shown = { query: "", showArchived: false };

  it.each(["applied", "interviewing"] as const)(
    "has the soonest next step first in %s, then those without a day, then the rest",
    (status) => {
      expect(ids(columnsOf(mixed(status), shown)[status])).toEqual([
        ...["4", "3", "5"],
        ...["2", "6"],
        ...["1", "7"],
      ]);
    }
  );

  it.each(["drafting", "closed"] as const)("leaves the order of %s alone", (status) => {
    expect(ids(columnsOf(mixed(status), shown)[status])).toEqual([..."1234567"]);
  });

  it("shows a card being moved where its next step puts it", () => {
    const over = (moving: ApplicationRow, status: ApplicationRow["status"]) =>
      ids(
        columnsOf([...mixed("applied"), moving], { ...shown, preview: { id: moving.id, status } })[
          status
        ]
      );
    expect(over(row("9"), "applied")).toEqual(["4", "3", "5", "2", "6", "9", "1", "7"]);
    const moving = row("9", step("2027-01-12"));
    const landed = over(moving, "applied");
    expect(landed).toEqual(["4", "9", "3", "5", "2", "6", "1", "7"]);
    // It lands there: dropped, it is the most recently moved.
    const dropped = {
      ...moving,
      status: "applied" as const,
      statusChangedAt: new Date().toISOString(),
    };
    expect(ids(columnsOf([...mixed("applied"), dropped], shown).applied)).toEqual(landed);
  });
});

describe("a move", () => {
  it("closes with an outcome and clears the offer and the next step; opening again clears the outcome", () => {
    const nextStep = { text: "Interview", at: null };
    const offer = { status: "interviewing" as const, outcome: null, offer: true, nextStep };
    expect(moveTo(offer, "closed", "declined")).toEqual({
      status: "closed",
      outcome: "declined",
      offer: false,
      nextStep: null,
    });
    expect(
      moveTo({ status: "closed", outcome: "rejected", offer: false, nextStep: null }, "applied")
    ).toEqual({
      status: "applied",
      outcome: null,
      offer: false,
      nextStep: null,
    });
    expect(moveTo(offer, "applied")).toEqual({
      status: "applied",
      outcome: null,
      offer: false,
      nextStep,
    });
  });
});

describe("a card's words", () => {
  const page = { pagesNeeded: 1, pageTarget: 1, fits: true, linesOver: 0, lastPageFill: 0.5 };

  it("says the page count, or how far over the target it runs", () => {
    expect(fitText(page)).toBe("1 page");
    expect(fitText({ ...page, pagesNeeded: 2, pageTarget: null })).toBe("2 pages");
    expect(fitText({ ...page, fits: false, pagesNeeded: 2, linesOver: 3 })).toBe(
      "3 lines over 1 page"
    );
    expect(fitText({ ...page, fits: false, pageTarget: 2, pagesNeeded: 3, linesOver: 1 })).toBe(
      "1 line over 2 pages"
    );
  });
});
