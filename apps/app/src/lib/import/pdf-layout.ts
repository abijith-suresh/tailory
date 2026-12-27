import { isProse, isSectionHeading, MARKS } from "@tailory/core/parser";

import { findHeadings } from "./headings";

/**
 * Turns the text of a PDF, which is only pieces at positions, into the lines a reader sees. The
 * text it writes follows the marks the resume parser reads: "# " before a section heading, "• "
 * before a list item, " | " for a gap between two things on a line, a blank line for a space
 * above, and "\f" where another column starts.
 */

/** A piece of text on a page. y grows upwards, as it does in a PDF. */
export interface TextPiece {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
  font: string;
}

export interface PdfPage {
  width: number;
  pieces: TextPiece[];
  /** Where small filled shapes stand. A browser draws a list's dots this way. */
  dots: { x: number; y: number }[];
}

/** Pieces that stand together on a line, with no wide gap between them. */
interface Segment {
  text: string;
  x: number;
  /** Where its first word starts, when a list mark stands in front. */
  textX: number;
  end: number;
  y: number;
  height: number;
  /** The looks of its first and last piece. */
  style: string;
  endStyle: string;
  page: number;
  /** Whether it starts with a list mark. */
  item: boolean;
  /** Where the dot stands that a browser drew in front of it. */
  dot?: number;
}

interface Line {
  cells: Segment[];
  x: number;
  end: number;
  y: number;
  height: number;
  page: number;
  item: boolean;
}

/** A run of lines read from top to bottom, and the furthest right its text may go. */
interface Column {
  segments: Segment[];
  edge: number;
}

const BULLET_RE = new RegExp(`^[${MARKS}]\\s*|^[-–*·]\\s+`);
/** What a page's header calls the file: "Curriculum Vitae", "Resume – 2". */
const TITLE_RE = /curriculum vitae|\bcv\b|r[eé]sum[eé]|\bpage\b|\bof\b|[^\p{L}]+/giu;
const PAGE_NUMBER_RE = /^(?:page\s*)?\d{1,2}(?:\s*(?:of|\/)\s*\d{1,2})?$/i;
/** The end of an address. */
const CONTACT_RE = /(?:@|:\/\/|www\.)\S*$/;
const YEAR_RE = /\b(?:19|20)\d\d\b/;
const MONTH = "(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\\.?";
/** What a date starts with: "Mar 2019", "04/2020", "2012 –". */
const DATE_START_RE = new RegExp(`^(?:${MONTH}\\s\\d{4}|\\d{1,2}/\\d{4}|\\d{4}\\s*[–—-])`);
const DATE_END_RE = /(?:\b\d{4}|Present)$/;
/** A date that goes on in the line below: "October 2021 –", "September", "2017 – March". */
const OPEN_DATE_RE = new RegExp(`\\d\\s*[–—-]$|^(?:.*[–—-]\\s*)?${MONTH}$`);
/** What such a date goes on with: "– Present", "September 2021", "2019". */
const REST_OF_DATE_RE = new RegExp(
  `^(?:[–—-]\\s*)?(?:${MONTH}|[\\d/.]+|Present|Current|Now)(?:\\s+\\d{4})?(?:\\s*[–—-])?$`
);

/** "S K I L L S" as "SKILLS": letters set apart are still one word. */
function closeUp(text: string): string {
  const parts = text.split(" ");
  if (parts.length > 1 && parts.every((part) => /^\p{Lu}$/u.test(part))) return parts.join("");
  const short = parts.filter((part) => part.length <= 2 && /^[\p{Lu}&]+$/u.test(part)).length;
  return parts.length >= 4 && short >= parts.length * 0.7 ? parts.join("") : text;
}

const styleOf = ({ font, height }: TextPiece) => `${font} ${Math.round(height * 2)}`;

/**
 * Fonts that hold only icons and list marks. Their letters mean nothing, and none stands next to
 * another, as the letters of a word do.
 */
function findIconFonts(pages: PdfPage[]): Set<string> {
  const fonts = new Set<string>();
  const others = new Set<string>();
  for (const { pieces } of pages) {
    for (const [index, { text, font, x, y, height }] of pieces.entries()) {
      fonts.add(font);
      const next = pieces[index + 1];
      const isSpelled =
        next?.font === font && Math.abs(next.y - y) < 1 && next.x - x < height * 1.2;
      // A rating repeats one sign: five dots of five.
      const isSign = /^([\p{L}\p{Co}\p{So}])\1*$/u.test(text.trim());
      if ((isSpelled && next.text !== text) || !isSign) others.add(font);
    }
  }
  return new Set([...fonts].filter((font) => !others.has(font)));
}

/** Puts the pieces of a page that touch, or nearly do, into segments. */
function toSegments({ pieces, dots }: PdfPage, page: number, icons: Set<string>): Segment[] {
  const sorted = pieces
    .filter((piece) => piece.text.trim())
    .map((piece) => (icons.has(piece.font) ? { ...piece, text: "•" } : piece))
    .sort((a, b) => b.y - a.y);
  const rows: TextPiece[][] = [];
  for (const piece of sorted) {
    const row = rows.at(-1);
    const first = row?.[0];
    if (first && first.y - piece.y <= Math.max(2, Math.min(first.height, piece.height) * 0.45))
      row.push(piece);
    else rows.push([piece]);
  }

  // Where many pieces start, as the lines of a column do, a narrower gap parts two things.
  const starts = pieces.map((piece) => Math.round(piece.x));
  const isEdge = (x: number) => starts.filter((start) => start === Math.round(x)).length >= 4;

  const segments = rows.flatMap((row) => {
    const segments: Segment[] = [];
    let last: TextPiece | undefined;
    for (const piece of row.sort((a, b) => a.x - b.x)) {
      const segment = segments.at(-1);
      const gap = last ? piece.x - last.x - last.width : 0;
      const height = Math.min(piece.height, last?.height ?? piece.height);
      const isMark = BULLET_RE.test(`${segment?.text} `) && (segment?.text.length ?? 0) <= 2;
      // An address or a date too long for its column runs up to the next one, or over it.
      const isOverlong = [CONTACT_RE, DATE_END_RE, OPEN_DATE_RE].some((end) =>
        end.test(segment?.text ?? "")
      );
      // In type of one width a space is as wide as a letter.
      const letter = piece.width / piece.text.length;
      const isApart =
        gap >= height * 1.8 ||
        icons.has(piece.font) ||
        ((gap >= Math.max(height * 0.4, letter * 1.1) || isOverlong) && isEdge(piece.x));
      if (segment && isMark) segment.textX = piece.x;
      if (segment && (isMark || !isApart)) {
        const space = gap > Math.max(1, height * 0.15) || isMark ? " " : "";
        segment.text += space + closeUp(piece.text);
        segment.end = piece.x + piece.width;
        segment.endStyle = styleOf(piece);
      } else {
        segments.push({
          text: closeUp(piece.text),
          x: piece.x,
          textX: piece.x,
          end: piece.x + piece.width,
          y: piece.y,
          height: piece.height,
          style: styleOf(piece),
          endStyle: styleOf(piece),
          page,
          item: false,
        });
      }
      last = piece;
    }
    for (const segment of segments) {
      const { x, y, height } = segment;
      segment.text = closeUp(segment.text.replace(/\s+/g, " ").trim());
      segment.dot = dots.find(
        (dot) =>
          dot.x < x && dot.x > x - height * 2.5 && dot.y > y - height * 0.2 && dot.y < y + height
      )?.x;
      segment.item = segment.dot !== undefined || BULLET_RE.test(segment.text);
    }
    return segments;
  });
  return joinDates(segments);
}

/** Puts a date that a narrow column broke over lines back together, on its first line. */
function joinDates(segments: Segment[]): Segment[] {
  const joined = new Set<Segment>();
  for (const [index, segment] of segments.entries()) {
    if (joined.has(segment)) continue;
    const beside = segments.some((s) => s !== segment && Math.abs(s.y - segment.y) < 2);
    let y = segment.y;
    while (beside && (OPEN_DATE_RE.test(segment.text) || YEAR_RE.test(segment.text))) {
      const isOpen = OPEN_DATE_RE.test(segment.text);
      const next = segments.slice(index + 1).find((below) => {
        const isUnder = Math.abs(below.x - segment.x) < 3 || Math.abs(below.end - segment.end) < 3;
        if (!REST_OF_DATE_RE.test(below.text) || (!isOpen && /^\w/.test(below.text))) return false;
        return isUnder && !joined.has(below) && y > below.y && y - below.y < segment.height * 1.9;
      });
      if (!next) break;
      segment.text += ` ${next.text}`;
      y = next.y;
      joined.add(next);
    }
  }
  return segments.filter((segment) => !joined.has(segment));
}

/**
 * The lines at one end of a page that a wide space sets apart from the text, if any are. A page
 * may hold nothing but its number.
 */
function findMargin(segments: readonly Segment[]): Set<Segment> {
  const end = segments.findIndex((segment, index) => {
    const next = segments[index + 1];
    return !next || Math.abs(segment.y - next.y) > segment.height * 2.2;
  });
  const margin = segments.slice(0, end + 1);
  const isShort = new Set(margin.map(({ y }) => Math.round(y))).size <= 3;
  const isApart = margin.length < segments.length || segments.length === 1;
  return new Set(isShort && isApart ? margin : []);
}

/** Drops page numbers, and all but the first of a header or footer that each page repeats. */
function dropRepeats(pages: Segment[][]): Segment[][] {
  const seen = new Set<string>();
  // The name is the largest text on the first page. The lines at its ends may only repeat it.
  const [title] = (pages[0] ?? []).toSorted((a, b) => b.height - a.height);
  const isName = (text: string) => {
    const name: string[] = title?.text.toLowerCase().match(/\p{L}+/gu) ?? [];
    const words = text.toLowerCase().replace(TITLE_RE, " ").split(" ").filter(Boolean);
    return /\p{L}/u.test(text) && words.every((word) => name.includes(word));
  };
  return pages.map((segments) => {
    const margins = [segments, segments.toReversed()].map(findMargin);
    return segments.filter((segment) => {
      if (segment === title || !margins.some((margin) => margin.has(segment))) return true;
      if (PAGE_NUMBER_RE.test(segment.text) && (pages.length > 1 || /\D/.test(segment.text)))
        return false;
      if (isName(segment.text)) return false;
      const text = segment.text.replace(/\b\d{1,2}(?:\s*(?:of|\/)\s*\d{1,2})?$/, "");
      const key = `${text} ${Math.round(segment.y)}`;
      const isRepeat = seen.has(key);
      seen.add(key);
      return !isRepeat;
    });
  });
}

const share = <Item>(items: readonly Item[], test: (item: Item) => boolean) =>
  items.filter(test).length / items.length;

/**
 * Whether the narrower side is a column of its own, and not the dates or places that belong to
 * the lines beside them: it has several lines under one left edge, few of them dates. Both sides
 * have headings, or neither has and lines of one match none on the other.
 */
function isColumn(side: Segment[], other: Segment[], headings: Set<Segment>): boolean {
  const [isHeaded, isOtherHeaded] = [side, other].map((lines) =>
    lines.some((segment) => headings.has(segment))
  );
  const left = Math.min(...side.map((segment) => segment.x));
  return (
    side.length >= 4 &&
    other.length >= 4 &&
    share(side, (segment) => segment.x < left + 3 || segment.x < left + segment.height * 2.5) >
      0.6 &&
    share(side, (segment) => YEAR_RE.test(segment.text)) < 0.5 &&
    (isHeaded
      ? isOtherHeaded
      : share(side, (a) => other.every((b) => Math.abs(a.y - b.y) > 2)) > 0.3)
  );
}

/**
 * Where a page splits into two columns, and the rows from top to bottom that it splits. A page
 * splits where the one before it did (`known`), whether or not a heading stands on it.
 */
function findGutter(segments: Segment[], known?: number) {
  const headings = findHeadings(segments);
  const starts = new Map<number, number>();
  for (const { x } of segments) starts.set(Math.round(x), (starts.get(Math.round(x)) ?? 0) + 1);
  let best: { x: number; top: number; bottom: number; lines: number } | undefined;

  for (const [x, count] of starts) {
    if (count < 3) continue;
    const left = segments.filter((segment) => segment.x < x - 1);
    // The rows between two lines that cross the gutter, from the top of the page down.
    const crossing = left
      .filter(({ text, end }) => end > x - 6 && !(CONTACT_RE.test(text) && !text.includes(" ")))
      .map((segment) => segment.y);
    const cuts = [Number.POSITIVE_INFINITY, ...crossing.sort((a, b) => b - a), 0];
    for (let index = 1; index < cuts.length; index++) {
      const [top = 0, bottom = 0] = [cuts[index - 1], cuts[index]];
      const inside = segments.filter((segment) => segment.y < top && segment.y > bottom);
      const [a, b] = [
        inside.filter((segment) => segment.x < x - 1),
        inside.filter((segment) => segment.x >= x - 1),
      ];
      const [side, other] = a.length < b.length ? [a, b] : [b, a];
      const isKnown = known !== undefined && Math.abs(known - x) < 3;
      if (side.length <= (best?.lines ?? 0)) continue;
      if (!isKnown && !isColumn(side, other, headings)) continue;
      best = { x, top, bottom, lines: side.length };
    }
  }
  return best;
}

const widthOf = (segments: readonly Segment[]) =>
  Math.max(...segments.map((segment) => segment.end)) -
  Math.min(...segments.map((segment) => segment.x));

/** How far right text goes, but for an address that is too long to wrap. */
const furthestEnd = (segments: readonly Segment[]) =>
  Math.max(...segments.filter(({ text }) => !CONTACT_RE.test(text)).map(({ end }) => end));

/**
 * The columns of all pages, in reading order. A column goes on from one page to the next, and
 * text across the whole page after the first columns goes on from the wider one.
 */
function toColumns(pages: Segment[][], width: number): Column[] {
  const all = pages.flat();
  const margin = Math.min(...all.map((segment) => segment.x));
  const pageEdge = Math.max(width - margin, furthestEnd(all));
  const top: Column = { segments: [], edge: pageEdge };
  let columns: [Column, Column] | null = null;
  const wider = () =>
    columns ? columns.reduce((a, b) => (widthOf(b.segments) >= widthOf(a.segments) ? b : a)) : top;

  let known: number | undefined;
  for (const page of pages) {
    const gutter = findGutter(page, known);
    known = gutter?.x ?? known;
    if (!gutter) {
      wider().segments.push(...page);
      continue;
    }
    wider().segments.push(...page.filter((segment) => segment.y >= gutter.top));
    columns ??= [
      { segments: [], edge: gutter.x - 6 },
      { segments: [], edge: pageEdge },
    ];
    const inside = page.filter((s) => s.y < gutter.top && s.y > gutter.bottom);
    columns[0].segments.push(...inside.filter((segment) => segment.x < gutter.x - 1));
    columns[1].segments.push(...inside.filter((segment) => segment.x >= gutter.x - 1));
    wider().segments.push(...page.filter((segment) => segment.y <= gutter.bottom));
  }
  if (!columns) return [top];

  // The name is the largest text, and the column that holds it comes first.
  const largest = (column: Column) => Math.max(...column.segments.map((segment) => segment.height));
  const [left, right] = columns;
  return [top, ...(largest(right) > largest(left) + 1 ? [right, left] : [left, right])].filter(
    (column) => column.segments.length
  );
}

/** A column's segments, in order, as the lines they stand on. */
function toLines({ segments }: Column, headings: Set<Segment>): Line[] {
  const lines: Line[] = [];
  const isBeside = (a: Segment | Line, b: Segment) =>
    a.page === b.page && Math.abs(a.y - b.y) <= b.height * 0.45;
  // What stands beside a heading in the margin is the first line of its section. "Volunteer" with
  // only dates beside it is a role.
  const inMargin = new Set(
    [...headings].filter((heading) =>
      segments.some((s) => s !== heading && isBeside(heading, s) && !DATE_START_RE.test(s.text))
    )
  );
  for (const segment of segments) {
    const line = lines.at(-1);
    if (line && !inMargin.has(line.cells[0] as Segment) && isBeside(line, segment)) {
      line.cells.push(segment);
      line.end = segment.end;
      continue;
    }
    const { x, end, y, height, page, item } = segment;
    segment.x = segment.dot ?? x;
    lines.push({ cells: [segment], x, end, y, height, page, item });
  }
  return lines;
}

const mostCommon = <Value>(values: readonly Value[]): Value | undefined => {
  const counts = new Map<Value, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
};

const HOST = "(?:[\\p{L}\\d-]+\\.)+\\p{L}{2,}";
/** A whole address: "ada@northwind.com" and "github.com/ada". */
const WHOLE_CONTACT_RE = new RegExp(`(?:^|\\s|@|/)${HOST}(?:/\\S*)?$`, "u");
const OWN_CONTACT_RE = new RegExp(`^${HOST}(?:/|$)`, "u");

/** Whether an address too long for its column goes on in the line below. */
const isTorn = (above: string, text: string) =>
  CONTACT_RE.test(above) &&
  // LinkedIn's own export says "(LinkedIn)" after it.
  /^[\p{Ll}\d./_-]+(?: \(\p{L}+\))?$/u.test(text) &&
  !(WHOLE_CONTACT_RE.test(above) && OWN_CONTACT_RE.test(text));

/** Whether the first word of `to` has no room left before `edge` on the line of `from`. */
function fills(from: Segment, to: Segment, edge: number): boolean {
  const word = to.text.split(" ")[0] ?? "";
  return from.end + ((to.end - to.x) / to.text.length) * (word.length + 1) > edge;
}

/** The least space from one line to the next of the same look, which is that of a wrapped line. */
function findLeading(lines: Line[]): number {
  const pitches = lines.slice(1).flatMap((line, index) => {
    const [above, below] = [lines[index]?.cells[0] as Segment, line.cells[0] as Segment];
    const pitch = above.y - below.y;
    const isAlike = above.page === below.page && above.style === below.style;
    return isAlike && pitch > below.height * 0.9 ? [pitch] : [];
  });
  return Math.min(...pitches);
}

/** Without marks, list items show by an indent they share under the lines that head them. */
function findItemIndent(lines: Line[], headings: Line[]): number | undefined {
  const [first] = headings;
  if (!first) return undefined;
  const body = lines.slice(lines.indexOf(first)).filter((line) => !headings.includes(line));
  const margin = mostCommon(headings.map((line) => Math.round(line.x))) ?? 0;
  const indents = body.map((line) => Math.round(line.x)).filter((x) => x > margin + 5);
  const indent = mostCommon(indents);
  const shared = indents.filter((x) => x === indent).length;
  const isShared = shared >= 3 && shared < body.length && !body.some((line) => line.item);
  return isShared ? indent : undefined;
}

/** Writes one column as text. */
function writeColumn(column: Column, hyphenates: boolean): string[] {
  const headings = findHeadings(column.segments);
  const lines = toLines(column, headings);
  const headingLines = lines.filter(
    ({ cells }) => cells.length === 1 && headings.has(cells[0] as Segment)
  );
  const bodyStyle = mostCommon(lines.flatMap((line) => line.cells.map((cell) => cell.style)));
  const bodyHeight = mostCommon(lines.map((line) => line.height)) ?? 0;
  const furthest = furthestEnd(column.segments);
  const leading = findLeading(lines);
  const itemIndent = findItemIndent(lines, headingLines);

  /** Whether `to` carries on the text of `from`, which stopped only at the edge it wraps at. */
  const wraps = (from: Segment, to: Segment, edge: number) => {
    if (from.page === to.page && from.y - to.y > to.height * 1.9) return false;
    if (headings.has(from) !== headings.has(to)) return false;
    // A first name in large type, with the last name under it.
    if (from === lines[0]?.cells[0] && !from.text.includes(" ") && from.height > bodyHeight * 1.5)
      return from.style === to.style;
    // Under the first word of an item, past its mark, stands the rest of it.
    if (from.textX > from.x + 2 && Math.abs(from.textX - to.x) < 2) return true;
    if (from.endStyle !== to.style && from.style !== to.style) return false;
    if (isSectionHeading(from.text) && !/(?:and|&)$/i.test(from.text)) return false;
    if (CONTACT_RE.test(from.text)) return isTorn(from.text, to.text);
    // "Portland, Oregon" and the person's own site.
    if (OWN_CONTACT_RE.test(to.text) && !isProse(from.text)) return false;
    if (headings.has(to)) return fills(from, to, edge);

    // Nobody knows how wide a column is, only how wide its text gets.
    const known = Math.min(edge, furthest);
    const goesOn = /^[\p{Ll}(&]/u.test(to.text) || /[,&–-]$/.test(from.text);
    if (goesOn) return fills(from, to, known - to.height * 1.5);
    // A line that ends as "2023" or "(Fluent)" does is whole.
    if (/(?:\b\d{4}|\))$/.test(from.text)) return false;
    if (from.page === to.page && from.y - to.y > leading + to.height * 0.08) return false;
    if (to.style !== bodyStyle) return fills(from, to, known - to.height * 1.5);
    return fills(from, to, from.text.length > 40 ? known : edge);
  };

  const rows: Line[] = [];
  for (const [index, line] of lines.entries()) {
    const above = rows.at(-1);
    const [first] = line.cells as [Segment];
    // The cell it stands under. A wrapped item starts under its first word, past the mark.
    const at = above?.cells.findLastIndex((cell) =>
      [cell.x, cell.textX].some((x) => Math.abs(x - line.x) <= 3)
    );
    const from = above?.cells[at ?? -1];
    const edge = above?.cells[(at ?? 0) + 1]?.x ?? column.edge;
    if (from && !line.item && line.cells.length === 1 && wraps(from, first, edge)) {
      const { text, y, end, endStyle, page } = first;
      const torn = isTorn(from.text, text);
      const isSplit =
        !torn && hyphenates && /\p{Ll}{2}-$/u.test(from.text) && /^\p{Ll}{2}/u.test(text);
      const space = torn || /-$/.test(from.text) ? "" : " ";
      from.text = (isSplit ? from.text.slice(0, -1) : from.text) + space + text;
      Object.assign(from, { y, end, endStyle, page });
      continue;
    }
    if (BULLET_RE.test(first.text)) first.textX = lines[index + 1]?.x ?? line.x;
    rows.push(line);
  }

  return rows.flatMap((line, index) => {
    const above = rows[index - 1]?.cells[0];
    const text = line.cells
      .map((cell, at) => (at ? cell.text.replace(BULLET_RE, "") : cell.text))
      .filter(Boolean)
      .join(" | ");
    const isHeading = headingLines.includes(line);
    const isApart =
      above && (above.page === line.page ? above.y - line.y > line.height * 2.2 : isHeading);
    const plain = line.item ? text.replace(BULLET_RE, "") : text;
    // An icon stands in front of a date.
    const isItem = line.item
      ? !DATE_START_RE.test(plain)
      : Math.round(line.x) === itemIndent && !line.cells[1];
    const marked = isHeading ? `# ${text}` : isItem ? `• ${plain}` : plain;
    return isApart ? ["", marked] : [marked];
  });
}

/** `hyphenates` says that the program that made the file breaks words, and adds a hyphen. */
export function layOutText(pages: PdfPage[], hyphenates: boolean): string {
  const icons = findIconFonts(pages);
  const segments = dropRepeats(pages.map((page, index) => toSegments(page, index, icons)));
  if (!segments.some((page) => page.length)) return "";
  const width = Math.max(...pages.map((page) => page.width));
  return toColumns(segments, width)
    .map((column) => writeColumn(column, hyphenates).join("\n"))
    .join("\n\f\n");
}
