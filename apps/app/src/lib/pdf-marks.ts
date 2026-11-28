// Finds where text prints on a PDF's pages, from the text runs pdf.js reads, so the Application
// page can mark the agent's changes on the lines they touched. No DOM here, so it tests in Node.
//
// Matching ignores whitespace: pdf.js splits a wrapped line into runs and may or may not give the
// spaces between them, so "a b" on one line and "a" / "b" on two read the same.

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
  options: { start?: boolean } = {}
): { from: number; to: number } | null {
  const wanted = compact(query);
  if (!wanted) return null;
  for (const [haystack, needle] of [
    [index.text, wanted],
    // Headings may print in capitals.
    [index.lower, wanted.toLowerCase()],
  ] as const) {
    let at = haystack.indexOf(needle);
    while (at >= 0) {
      if (!options.start || index.starts.has(at)) return { from: at, to: at + needle.length };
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

/** Where a change's mark goes: highlight boxes for a reworded line, a point for a cut. */
export type MarkPlace =
  | { kind: "line"; boxes: Box[] }
  | { kind: "point"; page: number; top: number }
  | null;

/** The boxes `text` prints in, or null when it isn't on the page. */
export function placeLine(index: TextIndex, text: string): MarkPlace {
  const found = findText(index, text);
  if (!found) return null;
  const boxes = boxesFor(index, found.from, found.to);
  return boxes.length > 0 ? { kind: "line", boxes } : null;
}

/** The gap just after `text` ends (edge "after") or just before it starts ("before"). */
export function placePoint(
  index: TextIndex,
  anchor: { text: string; edge: "after" | "before"; start: boolean }
): MarkPlace {
  const found = findText(index, anchor.text, { start: anchor.start });
  if (!found) return null;
  const boxes = boxesFor(index, found.from, found.to);
  const box = anchor.edge === "after" ? boxes.at(-1) : boxes[0];
  if (!box) return null;
  return {
    kind: "point",
    page: box.page,
    top: anchor.edge === "after" ? box.top + box.height : box.top,
  };
}
