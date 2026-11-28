import { describe, expect, it } from "vitest";

import type { PreviewBlock } from "../../server/render";
import { regionsFor } from "./regions";

const blocks: PreviewBlock[] = [
  { page: 1, top: 40, section: "basics" },
  { page: 1, top: 120, section: "work" },
  { page: 1, top: 140, section: "work", item: "a" },
  { page: 1, top: 156, section: "work", item: "a" },
  { page: 1, top: 200, section: "work", item: "b" },
  { page: 2, top: 40, section: "work", item: "b" },
  { page: 2, top: 90, section: "skills" },
];

const lines = [
  [
    { top: 142, bottom: 152 },
    { top: 158, bottom: 168 },
    { top: 172, bottom: 182 },
    { top: 202, bottom: 212 },
    { top: 760, bottom: 770 },
  ],
  [
    { top: 42, bottom: 52 },
    { top: 58, bottom: 68 },
    { top: 92, bottom: 102 },
  ],
];

describe("regionsFor", () => {
  it("runs from an entry's first block to under its last line", () => {
    expect(regionsFor(blocks, lines, { section: "work", item: "a" })).toEqual([
      { page: 1, top: 140, bottom: 182 },
    ]);
  });

  it("gives an entry that crosses a page a region on each page", () => {
    expect(regionsFor(blocks, lines, { section: "work", item: "b" })).toEqual([
      { page: 1, top: 200, bottom: 770 },
      { page: 2, top: 40, bottom: 68 },
    ]);
  });

  it("finds nothing for an entry that isn't on the page", () => {
    expect(regionsFor(blocks, lines, { section: "work", item: "gone" })).toEqual([]);
  });
});
