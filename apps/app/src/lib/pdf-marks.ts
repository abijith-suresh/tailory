import type { Spot } from "../server/application-page";

// Finds where text prints on a PDF's pages, from the text runs pdf.js reads, so the Application
// page can mark the agent's changes on the lines they touched. No DOM here, so it tests in Node.
//
// Matching ignores whitespace: pdf.js splits a wrapped line into runs and may or may not give the
// spaces between them, so "a b" on one line and "a" / "b" on two read the same.

import { formatDisplayUrl } from "@tailory/core";

/** A run of text on a page. Positions and sizes are fractions of the page's width and height. */
export type TextRun = {
  page: number;
  text: string;
  left: number;
  top: number;
  width: number;
  height: number;
};

/** A rectangle on one page, in fractions of the page. */
export type Box = { page: number; left: number; top: number; width: number; height: number };

type Char = { run: number; offset: number; length: number };

export type TextIndex = {
  runs: readonly TextRun[];
  text: string;
  lower: string;
  chars: Char[];
  /** Where each run's first character falls in `text`. */
  starts: Set<number>;
};

const compact = (value: string) => value.normalize("NFKC").replace(/\s+/g, "");

/** Indexes the runs of every page, in reading order, for finding text in them. */
export function indexRuns(runs: readonly TextRun[]): TextIndex {
  let text = "";
  const chars: Char[] = [];
  const starts = new Set<number>();
  runs.forEach((run, index) => {
    const part = compact(run.text);
    if (!part) return;
    starts.add(text.length);
    for (let offset = 0; offset < part.length; offset++) {
      chars.push({ run: index, offset, length: part.length });
    }
    text += part;
  });
  return { runs, text, lower: text.toLowerCase(), chars, starts };
}

/** Where `query` prints: its first and last character in the index, or null. */
export function findText(
  index: TextIndex,
  query: string,
  /** `start` and `whole`: it begins a run, or fills runs. `from`: look no earlier than this. */
  options: { start?: boolean; whole?: boolean; from?: number } = {}
): { from: number; to: number } | null {
  const wanted = compact(query);
  if (!wanted) return null;
  for (const [haystack, needle] of [
    [index.text, wanted],
    // Headings may print in capitals.
    [index.lower, wanted.toLowerCase()],
  ] as const) {
    let at = haystack.indexOf(needle, options.from);
    while (at >= 0) {
      const to = at + needle.length;
      const begins = !(options.start || options.whole) || index.starts.has(at);
      const ends = !options.whole || index.starts.has(to) || to === haystack.length;
      if (begins && ends) return { from: at, to };
      at = haystack.indexOf(needle, at + 1);
    }
  }
  return null;
}

/**
 * The boxes a stretch of the index covers, one per line. Part of a run is measured in proportion
 * to its characters, which is close enough for a highlight.
 */
export function boxesFor(index: TextIndex, from: number, to: number): Box[] {
  const parts = new Map<number, { first: number; last: number; length: number }>();
  for (let at = from; at < to; at++) {
    const char = index.chars[at];
    if (!char) continue;
    const part = parts.get(char.run);
    if (part) part.last = char.offset;
    else parts.set(char.run, { first: char.offset, last: char.offset, length: char.length });
  }
  const boxes: Box[] = [];
  for (const [runIndex, part] of parts) {
    const run = index.runs[runIndex] as TextRun;
    const box: Box = {
      page: run.page,
      left: run.left + (run.width * part.first) / part.length,
      top: run.top,
      width: (run.width * (part.last + 1 - part.first)) / part.length,
      height: run.height,
    };
    const line = boxes.find(
      (other) => other.page === box.page && Math.abs(other.top - box.top) < box.height / 2
    );
    if (!line) {
      boxes.push(box);
      continue;
    }
    const left = Math.min(line.left, box.left);
    const right = Math.max(line.left + line.width, box.left + box.width);
    const top = Math.min(line.top, box.top);
    const bottom = Math.max(line.top + line.height, box.top + box.height);
    Object.assign(line, { left, width: right - left, top, height: bottom - top });
  }
  return boxes.sort((a, b) => a.page - b.page || a.top - b.top);
}

/** The left edge of the text, the leftmost a run starts on any page: where margin marks line up. */
export function textLeft(runs: readonly TextRun[]): number {
  let left = 1;
  for (const run of runs) if (compact(run.text)) left = Math.min(left, run.left);
  return left;
}

/** Where a change shows: on lines, beside a block of them, or at a point in the margin for a cut. */
export type MarkPlace =
  | { kind: "line" | "block"; boxes: Box[] }
  | { kind: "point"; page: number; top: number };

/** The point in the margin just after or before some boxes. */
export const beside = (boxes: readonly Box[], edge: "after" | "before"): MarkPlace | null => {
  const box = edge === "before" ? boxes[0] : boxes.at(-1);
  return box
    ? { kind: "point", page: box.page, top: edge === "after" ? box.top + box.height : box.top }
    : null;
};

/** Finds text as it prints: an address does without its "https://". */
export const findPrinted = (
  index: TextIndex,
  text: string,
  options?: Parameters<typeof findText>[2]
) =>
  findText(index, text, options) ??
  (/^https?:\/\/\S+$/i.test(text) ? findText(index, formatDisplayUrl(text) ?? "", options) : null);

/** Where `spot` is on the pages, or null when its text isn't on them. */
export function placeSpot(index: TextIndex, spot: Spot): MarkPlace | null {
  const under = spot.after ? findText(index, spot.after, { start: true }) : null;
  const options = { start: spot.start, whole: spot.whole, from: under?.to };
  const found = findPrinted(index, spot.text, options);
  if (!found) return null;
  const boxes = boxesFor(index, found.from, found.to);
  if (spot.edge !== "on") return beside(boxes, spot.edge);
  return boxes.length > 0 ? { kind: "line", boxes } : null;
}

/** The page and height a place starts at. */
export const startOf = (place: MarkPlace): { page: number; top: number } =>
  place.kind === "point" ? place : (place.boxes[0] as Box);

/** The order of two places down the pages, and along a line. */
export const downThePage = (a: MarkPlace, b: MarkPlace) => {
  const [one, other] = [startOf(a), startOf(b)];
  const left = (place: MarkPlace) => (place.kind === "point" ? 0 : (place.boxes[0]?.left ?? 0));
  const sameLine = Math.abs(one.top - other.top) < SAME_LINE;
  return one.page - other.page || (sameLine ? left(a) - left(b) : one.top - other.top);
};
/** Closer than this, two places are on one line: a fraction of the page. */
const SAME_LINE = 0.004;

const meet = (a: MarkPlace, b: MarkPlace, reach: number) => {
  if (a.kind === "point" || b.kind === "point") {
    return (
      a.kind === b.kind &&
      startOf(a).page === startOf(b).page &&
      Math.abs(startOf(a).top - startOf(b).top) < reach
    );
  }
  if (a.kind !== b.kind) return false;
  return a.boxes.some((one) =>
    b.boxes.some(
      (other) =>
        one.page === other.page &&
        Math.abs(one.top - other.top) < one.height / 2 &&
        one.left < other.left + other.width &&
        other.left < one.left + one.width
    )
  );
};

/** One mark on the pages: what it stands for, and everywhere it shows, down the pages. */
export type Mark<Item> = { items: Item[]; places: MarkPlace[] };

/**
 * The marks for what is `placed`, with those at the same spot joined into one: cuts closer than
 * `reach`, a fraction of the page, and changes to the same text.
 */
export function joinMarks<Item>(
  placed: readonly { item: Item; places: readonly MarkPlace[] }[],
  reach: number
): Mark<Item>[] {
  const marks: Mark<Item>[] = [];
  for (const { item, places } of placed) {
    const mark = marks.find((other) =>
      other.places.some((one) => places.some((place) => meet(one, place, reach)))
    );
    if (mark) {
      mark.items.push(item);
      const more = places.filter((place) => !mark.places.some((one) => meet(one, place, reach)));
      mark.places = [...mark.places, ...more].sort(downThePage);
    } else marks.push({ items: [item], places: [...places] });
  }
  return marks;
}
