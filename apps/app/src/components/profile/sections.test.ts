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
const projects = sectionSpec("projects");
const education = sectionSpec("education");
const volunteer = sectionSpec("volunteer");
const awards = sectionSpec("awards");
const certificates = sectionSpec("certificates");
const publications = sectionSpec("publications");
const skills = sectionSpec("skills");
if (
  !work ||
  !projects ||
  !education ||
  !volunteer ||
  !awards ||
  !certificates ||
  !publications ||
  !skills
) {
  throw new Error("missing sections");
}

const job = (id: string, startDate: string, endDate = ""): Entry => ({
  ...blankEntry(work, id),
  position: id,
  startDate,
  endDate,
});

const project = (id: string, startDate?: string, endDate?: string): Entry => ({
  id,
  name: id,
  ...(startDate === undefined ? {} : { startDate }),
  ...(endDate === undefined ? {} : { endDate }),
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

  it("puts undated entries after dated ones, keeping their stored order", () => {
    const sorted = sortEntries(projects, [
      project("undated-1"),
      project("older", "Jan 2020"),
      project("undated-2", "", ""),
      project("newer", "Mar 2022"),
      project("undated-3"),
    ]);
    expect(sorted.map((e) => e.id)).toEqual([
      "newer",
      "older",
      "undated-1",
      "undated-2",
      "undated-3",
    ]);
  });

  it("leaves undated sections in their own order", () => {
    const groups = [
      { id: "b", name: "B" },
      { id: "a", name: "A" },
    ];
    expect(sortEntries(skills, groups).map((e) => e.id)).toEqual(["b", "a"]);
  });

  it("takes a skill group without a name, and names its row by its skills", () => {
    const plain = { ...blankEntry(skills, "s"), keywords: ["Go", "SQL"] };
    expect(entryProblem(skills, plain)).toBeNull();
    expect([skills.rowTitle(plain), skills.rowSub(plain)]).toEqual(["Go, SQL", ""]);
    expect(entryProblem(skills, blankEntry(skills, "s"))).toEqual(["name", "Group is needed"]);
  });

  it("says what an entry is missing, in the label's place", () => {
    expect(entryProblem(work, blankEntry(work, "x"))).toEqual(["position", "Role is needed"]);
    expect(entryProblem(work, job("x", ""))).toEqual(["startDate", "Start is needed"]);
    expect(entryProblem(education, { ...blankEntry(education, "x"), institution: "MIT" })).toEqual([
      "startDate",
      "Start is needed",
    ]);
    expect(entryProblem(volunteer, { ...blankEntry(volunteer, "x"), position: "Coach" })).toEqual([
      "startDate",
      "Start is needed",
    ]);
    expect(entryProblem(work, job("x", "Mar 2022", "Jan 2020"))).toEqual([
      "endDate",
      "Ends before it starts",
    ]);
    expect(entryProblem(work, job("x", "Mar 2022", "Present"))).toBeNull();
  });

  it("asks for a web address in a link", () => {
    const linked = (url: string) => entryProblem(projects, { ...project("x"), url });
    expect(linked("my site")).toEqual(["url", "Enter a web address, like github.com/you"]);
    expect(linked("github.com/ada")).toBeNull();
    expect(linked("")).toBeNull();
  });

  it("treats dates as optional outside work, education and volunteering", () => {
    expect(entryProblem(projects, project("x"))).toBeNull();
    expect(entryProblem(projects, project("x", "", "Mar 2022"))).toBeNull();
    expect(entryProblem(projects, project("x", "Mar 2022", "Jan 2020"))).toEqual([
      "endDate",
      "Ends before it starts",
    ]);
    expect(entryProblem(awards, { ...blankEntry(awards, "x"), title: "Winner" })).toBeNull();
    expect(
      entryProblem(certificates, { ...blankEntry(certificates, "x"), name: "Cert" })
    ).toBeNull();
    expect(
      entryProblem(publications, { ...blankEntry(publications, "x"), name: "Paper" })
    ).toBeNull();
  });

  it("shows dates the way a row does", () => {
    expect(entryWhen(work, job("x", "Mar 2022", "Present"))).toBe("Mar 2022 – Present");
    expect(entryWhen(skills, { id: "s" })).toBe("");
  });
});
