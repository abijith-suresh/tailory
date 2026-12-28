import {
  type Box,
  beside as besideOf,
  boxesFor,
  findPrinted,
  findText,
  indexRuns,
  type MarkPlace,
  type TextIndex,
  type TextRun,
} from "../../lib/pdf-marks";
import type { PartSpot } from "../../server/profile-spots";
import type { PrintedPreview } from "../../server/render";

/** A part of the resume: a section (`basics` or a section key), an entry in it, or a line of one. */
export type Part = { section: string; item?: string | null; line?: string | null };

export const samePart = (a: Part | null | undefined, b: Part | null | undefined) =>
  a === b ||
  (a?.section === b?.section &&
    (a?.item ?? null) === (b?.item ?? null) &&
    (a?.line ?? null) === (b?.line ?? null));

/** Which part of the resume prints where. Pages count from 0; places are fractions of a page. */
export type PrintMap = {
  /** The part at a place: the smallest there is, or null for bare paper. */
  at: (page: number, x: number, y: number) => Part | null;
  /** Where a part prints: a box on each page it reaches, or one per line beside other entries. */
  boxes: (part: Part) => Box[];
  /** Where a change to a part shows, or null when it isn't on the pages. */
  place: (spot: PartSpot) => MarkPlace | null;
};

type Print = Pick<PrintedPreview, "pageSize" | "margins" | "blocks" | "inline">;
type Strip = { part: Part; page: number; top: number; bottom: number; runs: TextRun[] };

// In points. A tint stands a little clear of its text, and the paper just under a line is the line's.
const SIDE = 8;
const EDGE = 2;
const UNDER = 8;

/**
 * Finds the parts of a print on its drawn pages. The print's blocks say where each part starts; a
 * run of text belongs to the last block that starts above it, on its own page or, where a
 * paragraph runs on, the page before.
 */
export function mapPrint(print: Print, runs: readonly TextRun[]): PrintMap {
  const [width, height] = print.pageSize;
  const [left, , right] = print.margins;
  const column = { left: (left - SIDE) / width, width: (width - left - right + SIDE * 2) / width };
  const [edge, under] = [EDGE / height, UNDER / height];

  const strips: Strip[] = [];
  const stripOf = new Map<string, Strip>();
  /** The text of each section, under its heading. */
  const body = new Map<string, TextRun[]>();
  const headings = new Map<string, number>();
  print.blocks.forEach(({ section }, index) => {
    if (!headings.has(section)) headings.set(section, index);
  });
  for (const run of runs) {
    if (!run.text.trim()) continue;
    const middle = (run.top + run.height / 2) * height;
    const index = print.blocks.findLastIndex(
      (block) => block.page <= run.page || (block.page === run.page + 1 && block.top <= middle)
    );
    const block = print.blocks[index];
    if (!block) continue;
    const { section, item, line } = block;
    if (headings.get(section) !== index) body.set(section, [...(body.get(section) ?? []), run]);
    const bottom = run.top + run.height;
    const key = `${index}/${run.page}`;
    const strip = stripOf.get(key);
    if (strip) {
      strip.top = Math.min(strip.top, run.top);
      strip.bottom = Math.max(strip.bottom, bottom);
      strip.runs.push(run);
    } else {
      const part = { section, item, line };
      const next = { part, page: run.page, top: run.top, bottom, runs: [run] };
      stripOf.set(key, next);
      strips.push(next);
    }
  }
  strips.sort((a, b) => a.page - b.page || a.top - b.top);

  // Entries that share their lines: each is looked for after the one before it.
  const inline: { part: Part; boxes: Box[]; index: TextIndex; from: number; to: number }[] = [];
  for (const [section, text] of body) {
    const entries = print.inline.filter((entry) => entry.section === section);
    if (entries.length === 0) continue;
    const index = indexRuns(text);
    let from = 0;
    for (const { item, text: printed } of entries) {
      const found = findText(index, printed, { from });
      if (!found) continue;
      from = found.to;
      const boxes = boxesFor(index, found.from, found.to).map((box) => ({
        ...box,
        left: box.left - EDGE / width,
        width: box.width + (EDGE * 2) / width,
      }));
      inline.push({ part: { section, item }, boxes, index, ...found });
    }
  }

  const besideIn = (part: Part) =>
    part.item ? inline.find((entry) => samePart(entry.part, part)) : undefined;

  /** The first of `texts` that prints in a part, leaving out the bullets under an entry. */
  const textIn = (part: Part, texts: readonly string[]) => {
    const entry = besideIn(part);
    if (entry) {
      const { index, from, to } = entry;
      for (const text of texts) {
        const found = findPrinted(index, text, { from });
        if (found && found.to <= to) return boxesFor(index, found.from, found.to);
      }
      return [];
    }
    const within = strips.filter(
      ({ part: own }) =>
        own.section === part.section &&
        (own.item ?? null) === (part.item ?? null) &&
        (own.line === part.line || (!part.line && own.line?.startsWith(`${part.item}:`)))
    );
    const index = indexRuns(within.flatMap(({ runs }) => runs));
    for (const text of texts) {
      const found = findPrinted(index, text);
      if (found) return boxesFor(index, found.from, found.to);
    }
    return [];
  };

  const map: PrintMap = {
    at(page, x, y) {
      if (x < column.left || x > column.left + column.width) return null;
      const strip = strips.findLast((other) => other.page === page && other.top - edge <= y);
      if (!strip || y > strip.bottom + under) return null;
      const beside = inline.find(
        ({ part, boxes }) =>
          part.section === strip.part.section &&
          boxes.some(
            (box) =>
              box.page === page &&
              x >= box.left &&
              x <= box.left + box.width &&
              y >= box.top - edge &&
              y <= box.top + box.height + edge
          )
      );
      return beside?.part ?? strip.part;
    },
    boxes(part) {
      const entry = besideIn(part);
      if (entry) return entry.boxes;
      const boxes: Box[] = [];
      for (const { part: own, page, top, bottom } of strips) {
        if (own.section !== part.section) continue;
        if ((part.item && own.item !== part.item) || (part.line && own.line !== part.line))
          continue;
        const box = boxes.at(-1);
        // Down the page, so each one only takes the box further.
        if (box?.page === page) box.height = Math.max(box.height, bottom + edge - box.top);
        else boxes.push({ page, ...column, top: top - edge, height: bottom - top + edge * 2 });
      }
      return boxes;
    },
    place({ part, edge, texts }) {
      if (edge !== "on") return besideOf(map.boxes(part), edge);
      if (!texts) {
        const boxes = map.boxes(part);
        const kind = besideIn(part) ? "line" : "block";
        return boxes.length > 0 ? { kind, boxes } : null;
      }
      const boxes = textIn(part, texts);
      return boxes.length > 0 ? { kind: "line", boxes } : null;
    },
  };
  return map;
}
