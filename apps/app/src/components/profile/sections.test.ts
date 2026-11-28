import { describe, expect, it } from "vitest";

import {
  blankEntry,
  type Entry,
  entryProblem,
  entryWhen,
  sectionSpec,
  sortEntries,
} from "./sections";

const work = sectionSpec("work");
const skills = sectionSpec("skills");
if (!work || !skills) throw new Error("missing sections");

const job = (id: string, startDate: string, endDate = ""): Entry => ({
  ...blankEntry(work, id),
  position: id,
  startDate,
  endDate,
});

describe("the profile's sections", () => {
  it("sorts entries newest first: ongoing, then by end, then by start", () => {
    const sorted = sortEntries(work, [
      job("old", "Jan 2015", "Dec 2016"),
      job("undated", ""),
      job("now", "Mar 2022", "Present"),
      job("mid", "Jun 2019", "Feb 2022"),
      job("same-end-later-start", "Jan 2021", "Feb 2022"),
    ]);
    expect(sorted.map((e) => e.id)).toEqual([
      "now",
      "same-end-later-start",
      "mid",
      "old",
      "undated",
    ]);
  });

  it("leaves undated sections in their own order", () => {
    const groups = [
      { id: "b", name: "B" },
      { id: "a", name: "A" },
    ];
    expect(sortEntries(skills, groups).map((e) => e.id)).toEqual(["b", "a"]);
  });

  it("says what an entry is missing, in the label's place", () => {
    expect(entryProblem(work, blankEntry(work, "x"))).toEqual(["position", "Role is needed"]);
    expect(entryProblem(work, job("x", ""))).toEqual(["startDate", "Start is needed"]);
    expect(entryProblem(work, job("x", "Mar 2022", "Jan 2020"))).toEqual([
      "endDate",
      "Ends before it starts",
    ]);
    expect(entryProblem(work, job("x", "Mar 2022", "Present"))).toBeNull();
  });

  it("shows dates the way a row does", () => {
    expect(entryWhen(work, job("x", "Mar 2022", "Present"))).toBe("Mar 2022 – Now");
    expect(entryWhen(skills, { id: "s" })).toBe("");
  });
});
