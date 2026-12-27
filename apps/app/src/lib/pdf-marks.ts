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

/** Where a change's mark goes: highlight boxes on a line, or a point in the margin for a cut. */
export type MarkPlace =
  | { kind: "line"; boxes: Box[] }
  | { kind: "point"; page: number; top: number };

/** Where `spot` is on the pages, or null when its text isn't on them. */
export function placeSpot(index: TextIndex, spot: Spot): MarkPlace | null {
  const under = spot.after ? findText(index, spot.after, { start: true }) : null;
  const options = { start: spot.start, whole: spot.whole, from: under?.to };
  // An address prints without its "https://".
  const found =
    findText(index, spot.text, options) ??
    (/^https?:\/\/\S+$/i.test(spot.text)
      ? findText(index, formatDisplayUrl(spot.text) ?? "", options)
      : null);
  if (!found) return null;
  const boxes = boxesFor(index, found.from, found.to);
  const box = spot.edge === "before" ? boxes[0] : boxes.at(-1);
  if (!box) return null;
  if (spot.edge === "on") return { kind: "line", boxes };
  return {
    kind: "point",
    page: box.page,
    top: spot.edge === "after" ? box.top + box.height : box.top,
  };
}

/** One mark on the pages, for one change or for several at the same spot. */
export type Mark<Item> = { items: Item[]; place: MarkPlace };

const startOf = (place: MarkPlace) => (place.kind === "line" ? (place.boxes[0] as Box) : place);

const meets = (a: MarkPlace, b: MarkPlace, reach: number) => {
  const [one, other] = [startOf(a), startOf(b)];
  if (one.page !== other.page) return false;
  if ("left" in one && "left" in other) {
    return (
      Math.abs(one.top - other.top) < one.height / 2 &&
      one.left < other.left + other.width &&
      other.left < one.left + one.width
    );
  }
  return a.kind === b.kind && Math.abs(one.top - other.top) < reach;
};

/**
 * The marks down the pages, with those at the same spot joined into one: cuts closer than
 * `reach`, a fraction of the page, and changes to the same text.
 */
export function joinMarks<Item>(
  placed: readonly { item: Item; place: MarkPlace }[],
  reach: number
): Mark<Item>[] {
  const marks: Mark<Item>[] = [];
  const down = [...placed].sort((a, b) => {
    const [one, other] = [startOf(a.place), startOf(b.place)];
    return one.page - other.page || one.top - other.top;
  });
  for (const { item, place } of down) {
    const mark = marks.find((other) => meets(other.place, place, reach));
    if (mark) mark.items.push(item);
    else marks.push({ items: [item], place });
  }
  return marks;
}
