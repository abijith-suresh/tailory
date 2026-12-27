import { EMPTY_RESUME, type ResumeSchema } from "@tailory/core";
import { describe, expect, it } from "vitest";

import { withSavedLinks } from "./profile";

const resume = (url: string): ResumeSchema => ({
  ...structuredClone(EMPTY_RESUME),
  basics: {
    ...structuredClone(EMPTY_RESUME.basics),
    name: "Ada",
    url,
    profiles: [{ id: "link", network: url.startsWith("https") ? "Medium" : "", username: "", url }],
  },
  work: [{ id: "job", name: "Acme", position: "Engineer", url }],
});
const SAVED = resume("https://medium.com/@ada");

describe("withSavedLinks", () => {
  it.each(["my site", "mailto:ada@example.com"])("keeps the stored addresses over %s", (typed) => {
    const edited = resume(typed);
    edited.basics.name = "Ada Lovelace";
    expect(withSavedLinks(edited, SAVED)).toEqual({
      ...SAVED,
      basics: { ...SAVED.basics, name: "Ada Lovelace" },
    });
  });

  it.each(["", "ada.dev", "müller.de"])("takes %j, as it can be stored", (typed) => {
    expect(withSavedLinks(resume(typed), SAVED)).toEqual(resume(typed));
  });

  it("stores no address for a new link or entry that hasn't one yet", () => {
    const empty = structuredClone(EMPTY_RESUME);
    expect(withSavedLinks(resume("my site"), empty)).toMatchObject({
      basics: { profiles: [{ url: "" }] },
      work: [{ name: "Acme", url: "" }],
    });
  });
});
