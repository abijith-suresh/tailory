import { normalizeResume } from "@tailory/core";
import { describe, expect, it } from "vitest";

import { include, isStale, leftOutNote, reword, SUMMARY_KEY, savedToProfile } from "./tailoring";

describe("include", () => {
  it("adds and removes an id once", () => {
    expect(include(["a"], "b", false)).toEqual(["a", "b"]);
    expect(include(["a", "b"], "b", false)).toEqual(["a", "b"]);
    expect(include(["a", "b"], "a", true)).toEqual(["b"]);
  });
});

describe("reword", () => {
  const profile = "Cut the bundle by 38%.";

  it("keeps the profile text the rewording was based on", () => {
    const once = reword([], "b1", "text", "Cut it by 38%.", profile);
    expect(once).toEqual([
      { itemId: "b1", field: "text", text: "Cut it by 38%.", baseText: profile },
    ]);
    const twice = reword(
      [{ ...once[0], baseText: "Older words" } as never],
      "b1",
      "text",
      "Cut it by a third.",
      profile
    );
    expect(twice[0]?.baseText).toBe("Older words");
  });

  it("goes back to the profile for empty or the same words, but not mid-typing", () => {
    const worded = reword([], "b1", "text", "New", profile);
    expect(reword(worded, "b1", "text", "", profile)).toEqual([]);
    expect(reword(worded, "b1", "text", ` ${profile}  `, profile)).toEqual([]);
    // A space typed after the profile's words stays while typing.
    expect(reword(worded, "b1", "text", `${profile} `, profile, true)[0]?.text).toBe(`${profile} `);
    expect(reword(worded, "b1", "text", profile, profile, true)).toEqual([]);
  });

  it("is stale when the profile changed since", () => {
    const [rewording] = reword([], "b1", "text", "New", profile);
    expect(isStale(rewording, profile)).toBe(false);
    expect(isStale(rewording, "Cut the bundle  by 38%.")).toBe(false);
    expect(isStale(rewording, "Cut the bundle by 40%.")).toBe(true);
    expect(isStale(undefined, "anything")).toBe(false);
  });
});

describe("savedToProfile", () => {
  const before = "Cut the bundle.";
  const saved = "Cut the bundle by 38%.";
  const other = { itemId: "b2", field: "text", text: "Other", baseText: "Another" };
  const own = (text: string) => [other, ...reword([], "b1", "text", text, before)];

  it("drops the application's own words when they are the ones saved", () => {
    expect(savedToProfile(own(saved), "b1", "text", saved, before)).toEqual([other]);
  });

  it("keeps words typed since, based on what the profile says now", () => {
    const newer = "Cut the bundle by 38% in a week.";
    expect(savedToProfile(own(newer), "b1", "text", saved, before)).toEqual([
      other,
      { itemId: "b1", field: "text", text: newer, baseText: saved },
    ]);
    // Typed back to what the profile said: no words of its own until the profile changes.
    expect(savedToProfile([other], "b1", "text", saved, before)).toEqual([
      other,
      { itemId: "b1", field: "text", text: before, baseText: saved },
    ]);
  });
});

describe("leftOutNote", () => {
  const profile = normalizeResume({
    basics: { name: "Ada", summary: "Builds things." },
    work: [
      { id: "a", name: "Cartwheel", position: "One" },
      { id: "b", name: "Fernway", position: "Two" },
    ],
  });

  it("counts the entries left out, and says when they all are", () => {
    expect(leftOutNote(profile, [], "work")).toBeUndefined();
    expect(leftOutNote(profile, ["a"], "work")).toBe("1 left out");
    expect(leftOutNote(profile, ["a", "b"], "work")).toBe("Left out");
  });

  it("counts bullets left out too, and those of an entry left out only as the entry", () => {
    const printed = normalizeResume({
      basics: { name: "Ada" },
      work: [
        { id: "a", name: "Cartwheel", position: "One", highlights: [{ id: "a1", text: "Built" }] },
        {
          id: "b",
          name: "Fernway",
          position: "Two",
          highlights: [
            { id: "b1", text: "Ran" },
            { id: "b2", text: "Led" },
          ],
        },
      ],
    });
    expect(leftOutNote(printed, ["a1", "b1"], "work")).toBe("2 left out");
    expect(leftOutNote(printed, ["a", "a1", "b1"], "work")).toBe("2 left out");
  });

  it("says when the summary is, and nothing for a section with nothing in it", () => {
    expect(leftOutNote(profile, [SUMMARY_KEY], "summary")).toBe("Left out");
    expect(leftOutNote(profile, [], "summary")).toBeUndefined();
    expect(leftOutNote(profile, ["a"], "projects")).toBeUndefined();
  });
});
