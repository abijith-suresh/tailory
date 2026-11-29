import { EMPTY_RESUME, type ResumeBasics, type ResumeSectionKey } from "@tailory/core";
import { describe, expect, it } from "vitest";

import { contactItems, include, isStale, moveSection, placeText, reword } from "./tailoring";

describe("contactItems", () => {
  it("lists the filled-in contact details by the keys that leave them out", () => {
    const basics: ResumeBasics = {
      ...structuredClone(EMPTY_RESUME).basics,
      email: "maya@example.com",
      phone: "",
      url: "https://www.mayaf.dev/",
      location: { city: "Lisbon", countryCode: "PT" },
      profiles: [
        { id: "gh", network: "GitHub", username: "", url: "https://github.com/maya" },
        { id: "empty", network: "", username: "", url: "" },
      ],
    };
    expect(contactItems(basics)).toEqual([
      { key: "contact:email", label: "Email", text: "maya@example.com" },
      { key: "contact:location", label: "Location", text: "Lisbon, Portugal" },
      { key: "contact:url", label: "Website", text: "mayaf.dev" },
      { key: "contact:profile:gh", label: "GitHub", text: "github.com/maya" },
    ]);
  });
});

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

describe("moveSection", () => {
  const order: ResumeSectionKey[] = ["summary", "work", "awards", "projects", "education"];
  const printed = (key: ResumeSectionKey) => key !== "awards";

  it("moves one place among the sections that print, stepping over empty ones", () => {
    expect(moveSection(order, "work", 1, printed)).toEqual([
      "summary",
      "awards",
      "projects",
      "work",
      "education",
    ]);
    expect(moveSection(order, "work", -1, printed)).toEqual([
      "work",
      "summary",
      "awards",
      "projects",
      "education",
    ]);
  });

  it("can't move past either end", () => {
    expect(moveSection(order, "summary", -1, printed)).toBeNull();
    expect(moveSection(order, "education", 1, printed)).toBeNull();
  });

  it("names the place", () => {
    expect(placeText(1)).toBe("First section on the page");
    expect(placeText(12)).toBe("Number 12 section on the page");
  });
});
