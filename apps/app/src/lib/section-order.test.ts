import type { ResumeSectionKey } from "@tailory/core";
import { describe, expect, it } from "vitest";

import { moveSection } from "./section-order";

// Projects and volunteer have nothing in them, so the list leaves them out.
const order: ResumeSectionKey[] = [
  "summary",
  "work",
  "projects",
  "education",
  "volunteer",
  "skills",
];
const listed: ResumeSectionKey[] = ["summary", "work", "education", "skills"];

describe("moveSection", () => {
  it("goes just past the listed section that was there", () => {
    expect(moveSection(order, listed, "work", 2)).toEqual([
      "summary",
      "projects",
      "education",
      "work",
      "volunteer",
      "skills",
    ]);
    expect(moveSection(order, listed, "education", 1)).toEqual([
      "summary",
      "education",
      "work",
      "projects",
      "volunteer",
      "skills",
    ]);
  });

  it("moves across several places at once", () => {
    expect(moveSection(order, listed, "skills", 0)).toEqual([
      "skills",
      "summary",
      "work",
      "projects",
      "education",
      "volunteer",
    ]);
  });

  it("is null when nothing moves", () => {
    expect(moveSection(order, listed, "work", 1)).toBeNull();
    expect(moveSection(order, listed, "summary", -1)).toBeNull();
    expect(moveSection(order, listed, "skills", 4)).toBeNull();
    expect(moveSection(order, listed, "projects", 0)).toBeNull();
  });
});
