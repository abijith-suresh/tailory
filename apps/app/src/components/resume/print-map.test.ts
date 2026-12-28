import { describe, expect, it } from "vitest";

import type { TextRun } from "../../lib/pdf-marks";
import type { PrintedPreview } from "../../server/render";
import { mapPrint } from "./print-map";

// A page of 100 by 100 points with margins of 20, so points read as hundredths of the page.
const blocks: PrintedPreview["blocks"] = [
  { page: 1, top: 10, section: "basics" },
  { page: 1, top: 20, section: "work" },
  { page: 1, top: 26, section: "work", item: "a" },
  { page: 1, top: 32, section: "work", item: "a", line: "a1" },
  { page: 1, top: 44, section: "work", item: "b" },
  { page: 1, top: 88, section: "work", item: "b", line: "b1" },
  { page: 2, top: 30, section: "skills" },
  { page: 2, top: 36, section: "skills" },
];

const run = (page: number, top: number, text = "words", left = 0.2, width = 0.5): TextRun => ({
  page,
  text,
  left,
  top: top / 100,
  width,
  height: 0.04,
});

const runs = [
  run(0, 10),
  run(0, 20, "WORK"),
  run(0, 26),
  run(0, 32),
  // The bullet's second line.
  run(0, 36),
  run(0, 44),
  run(0, 88),
  // The last bullet runs on to the next page.
  run(1, 20),
  run(1, 30, "SKILLS"),
  run(1, 36, "Web: HTML, CSS | ", 0.2, 0.34),
  run(1, 36, "Data: SQL", 0.54, 0.18),
  run(1, 42, "and R"),
];

const map = mapPrint(
  {
    pageSize: [100, 100],
    margins: [20, 10, 20, 10],
    blocks,
    inline: [
      { section: "skills", item: "web", text: "Web: HTML, CSS" },
      { section: "skills", item: "data", text: "Data: SQL and R" },
    ],
  },
  runs
);

const spans = (part: Parameters<typeof map.boxes>[0]) =>
  map
    .boxes(part)
    .map(({ page, top, height }) => [
      page,
      Math.round(top * 100),
      Math.round((top + height) * 100),
    ]);

describe("where a part prints", () => {
  it("runs from its first line to under its last, on every page it reaches", () => {
    expect(spans({ section: "work", item: "a" })).toEqual([[0, 24, 42]]);
    expect(spans({ section: "work", item: "a", line: "a1" })).toEqual([[0, 30, 42]]);
    expect(spans({ section: "work", item: "b" })).toEqual([
      [0, 42, 94],
      [1, 18, 26],
    ]);
    expect(spans({ section: "work" })).toEqual([
      [0, 18, 94],
      [1, 18, 26],
    ]);
  });

  it("is its own words for an entry that shares its line", () => {
    const boxes = map.boxes({ section: "skills", item: "data" });
    expect(boxes.map(({ top }) => Math.round(top * 100))).toEqual([36, 42]);
    expect(boxes[0]?.left).toBeCloseTo(0.52);
  });

  it("is nowhere for what doesn't print", () => {
    expect(map.boxes({ section: "awards" })).toEqual([]);
    expect(map.boxes({ section: "work", item: "gone" })).toEqual([]);
    expect(map.boxes({ section: "skills", item: "gone" })).toEqual([]);
  });
});

describe("what is at a place", () => {
  it("is the smallest part there", () => {
    expect(map.at(0, 0.5, 0.12)).toEqual({ section: "basics" });
    expect(map.at(0, 0.5, 0.22)).toEqual({ section: "work" });
    expect(map.at(0, 0.5, 0.28)).toEqual({ section: "work", item: "a" });
    expect(map.at(0, 0.5, 0.38)).toEqual({ section: "work", item: "a", line: "a1" });
    expect(map.at(1, 0.5, 0.22)).toEqual({ section: "work", item: "b", line: "b1" });
    expect(map.at(1, 0.3, 0.38)).toEqual({ section: "skills", item: "web" });
    expect(map.at(1, 0.6, 0.38)).toEqual({ section: "skills", item: "data" });
    expect(map.at(1, 0.3, 0.31)).toEqual({ section: "skills" });
  });

  it("is the line above just under it, and nothing on bare paper", () => {
    expect(map.at(0, 0.5, 0.41)).toEqual({ section: "work", item: "a", line: "a1" });
    expect(map.at(0, 0.5, 0.7)).toBeNull();
    expect(map.at(0, 0.05, 0.28)).toBeNull();
    expect(map.at(0, 0.5, 0.02)).toBeNull();
  });
});

describe("where a change to a part shows", () => {
  const place = (spot: Parameters<typeof map.place>[0]) => {
    const found = map.place(spot);
    if (!found) return null;
    const at = (top: number) => Math.round(top * 100);
    return found.kind === "point"
      ? [found.kind, found.page, at(found.top)]
      : [found.kind, ...found.boxes.map((box) => [box.page, at(box.top)])];
  };
  const a = { section: "work", item: "a" };

  it("is on its own words, in its own part and not where they print before", () => {
    expect(place({ part: a, edge: "on", texts: ["words"] })).toEqual(["line", [0, 26]]);
    expect(place({ part: { ...a, line: "a1" }, edge: "on", texts: ["words words"] })).toEqual([
      "line",
      [0, 32],
      [0, 36],
    ]);
    expect(
      place({ part: { section: "skills", item: "data" }, edge: "on", texts: ["SQL"] })
    ).toEqual(["line", [1, 36]]);
    expect(place({ part: a, edge: "on", texts: ["SQL"] })).toBeNull();
  });

  it("falls back to the next text where the first isn't printed", () => {
    expect(place({ part: a, edge: "on", texts: ["https://a.dev", "words"] })).toEqual([
      "line",
      [0, 26],
    ]);
  });

  it("is all of a new entry, and the margin beside what is gone", () => {
    expect(place({ part: a, edge: "on" })).toEqual(["block", [0, 24]]);
    expect(place({ part: a, edge: "after" })).toEqual(["point", 0, 42]);
    expect(place({ part: a, edge: "before" })).toEqual(["point", 0, 24]);
    expect(place({ part: { section: "awards" }, edge: "after" })).toBeNull();
  });
});
