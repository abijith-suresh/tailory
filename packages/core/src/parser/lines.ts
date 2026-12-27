/** Reads what one line of a resume holds: its dates, its links, and whether it can name anything. */

import { isNameLabel } from "./names.ts";

// The look behind keeps a long word from being tried again from each of its letters.
export const EMAIL_RE = /(?<![\w.+-])[\w.+-]+@(?:[\w-]+\.)+[a-z]{2,}/i;
export const PHONE_RE =
  /(?:\+\d{1,3}[\s.-]?(?:\(\d{1,4}\)[\s.-]?)?(?:\d[\s().-]?){6,13}\d|(?<!\d)\(?\d{2,4}\)?(?:[\s.-]\d{2,4}){2,4}|\b\d{5}(?:[\s-]?\d{5,6}|[\s-]\d{3}[\s-]\d{3})\b(?![\s-]?\d))(?:\s*(?:ext\.?|x)\s*\d{1,6}\b)?/i;
export const URL_RE = /https?:\/\/[^\s,)]+|(?:www|linkedin|github)\.[^\s,)]+/i;

const all = (pattern: RegExp) => new RegExp(pattern.source, "gi");

export const findUrls = (text: string): string[] => text.match(all(URL_RE)) ?? [];

/** The addresses on a line that holds nothing else. */
export const urlsOnly = (line: string): string[] =>
  /[A-Za-z0-9]/.test(line.replace(all(URL_RE), "")) ? [] : findUrls(line);

export const wordCount = (text: string) => text.split(/\s+/).filter(Boolean).length;

/** Whether a line stops mid-sentence, so that the next one can carry it on. */
const isUnfinished = (line: string) => !/[.!?:]$/.test(line);

// ─── Dates ─────────────────────────────────────────────────────────────────

const MONTH =
  "\\b(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\\b\\.?";
// Plausible years only, so counts like "10000 users" or "2500 dollars" are not dates.
const FULL_YEAR = "\\b(?:19|20)\\d{2}\\b";
const YEAR = `(?:${FULL_YEAR}|['’‘]\\d{2}\\b)`;
const DAY = "(?<!/)\\b(?:0?[1-9]|[12]\\d|3[01])(?:st|nd|rd|th)?\\b";
const DATE = `(?:${[
  // "March 2021", "Jan '19", "15 March 2017"
  `(?:${DAY}[\\s-]+)?${MONTH}[\\s,]*${YEAR}`,
  // "March 15, 2017"
  `${MONTH}\\s+${DAY},?\\s+${FULL_YEAR}`,
  `\\b(?:Q[1-4]|Spring|Summer|Autumn|Fall|Winter)\\s+${YEAR}`,
  // "03/2021", "03.2021", "15/03/2021"
  `\\b(?:\\d{1,2}[/.])?(?:0?[1-9]|1[0-2])[/.]${FULL_YEAR}`,
  `${FULL_YEAR}(?:-(?:0[1-9]|1[0-2])(?:-\\d{2})?\\b)?`,
  "\\b(?:Present|Current|Now|Today|Ongoing|(?:Till|To) (?:date|now))\\b",
].join("|")})`;
/** The "14" of "2012-14" or "2012/14". "2012-10" is October. */
const SHORT_END = `(?:(?:(?<=${FULL_YEAR}\\s?[-–—]\\s?)(?!0|1[0-2])|(?<=${FULL_YEAR}/))\\d{2}(?=\\s*(?:$|[|,;)])))`;

const YEAR_RE = new RegExp(YEAR);
/** "03/18 – 06/21" and "03/18 – Present": a short year counts only in a range. */
const SHORT_RANGE_RE =
  /(?<![\d/])((?:0?[1-9]|1[0-2])\/\d{2})\s*[-–—]\s*((?:0?[1-9]|1[0-2])\/\d{2}(?![\d/])|Present|Current|Now|Today)\b/i;
/** Words that say a date is still to come. They stay with it. */
const PLANNED_RE = /\b(expected|anticipated)(?:\s+graduation)?(?::|\s+in)?\s*$/i;
const RANGE_RE = new RegExp(`(${DATE})\\s*([-–—/]|\\bto\\b)\\s*(${DATE}|${SHORT_END})`, "i");
// One date counts only where it is set apart: at either end of a line, or beside a separator.
// "Census 2020 dashboard" is a name.
const LONE_DATE_RE = new RegExp(
  `(?<=^\\W*|[|,;(–—]\\s*|\\s-\\s)${DATE}|${DATE}(?=\\W*$|\\s*[|,;)–—]|\\s-\\s)`,
  "i"
);
const LAST_DATE_RE = new RegExp(`(?<=^|[\\s|,;(–—-])${DATE}\\)?$`, "i");
/** A preposition that leads into a date, as a sentence does: "in May 2021". */
const LEADS_INTO_DATE_RE =
  /\b(?:in|on|at|of|to|by|for|from|since|during|until|till|before|after|through|between)\s*$/i;

export interface Dates {
  startDate: string;
  endDate: string;
  /** The line without them. */
  rest: string;
}

/** "14" after "2012" is 2014, and "02" after "1998" is 2002. */
function fullEndYear(start: string, end: string): string {
  if (!/^\d{2}$/.test(end)) return end;
  const from = Number(YEAR_RE.exec(start)?.[0]);
  const year = from - (from % 100) + Number(end);
  return String(year < from ? year + 100 : year);
}

/** The first range on a line. After "/", a short year is only the next one, as in "2015/16". */
function findRange(line: string): RegExpExecArray | null {
  const range = RANGE_RE.exec(line);
  const [, start = "", separator, end = ""] = range ?? [];
  const isMonth =
    separator === "/" &&
    /^\d{2}$/.test(end) &&
    Number(fullEndYear(start, end)) !== Number(YEAR_RE.exec(start)?.[0]) + 1;
  return isMonth ? null : range;
}

/** "03/18" as "03/2018". */
const fullShortDate = (date: string) =>
  date.replace(/\/(\d{2})$/, (_, year: string) => `/${Number(year) > 50 ? 19 : 20}${year}`);

/** A line with its dates taken out, or null when it names none. */
export function takeDates(value: string): Dates | null {
  const line = value.replace(
    SHORT_RANGE_RE,
    (_, start: string, end: string) => `${fullShortDate(start)} – ${fullShortDate(end)}`
  );
  const range = findRange(line);
  const match = range ?? LONE_DATE_RE.exec(line);
  // "Present" on its own, with no year, is a word like any other.
  if (!match || !YEAR_RE.test(match[0])) return null;

  const startDate = range?.[1] ?? match[0];
  const before = line.slice(0, match.index);
  const planned = range ? null : PLANNED_RE.exec(before);
  const isSince = !range && /^since\s+$/i.test(before);
  const endDate = isSince ? "Present" : fullEndYear(startDate, range?.[3] ?? "");
  return {
    startDate: planned ? "" : startDate,
    endDate: planned ? `${planned[1]} ${startDate}` : endDate,
    rest: `${isSince ? "" : planned ? before.slice(0, planned.index) : before} ${line.slice(match.index + match[0].length)}`
      .replace(/\(\s*\)\.?/g, " ")
      .replace(/\(\s*,\s*/g, "(")
      .replace(/\s+/g, " ")
      .replace(/^[\s|,;:·–—-]+|[\s|,;:·–—-]+\.?$/g, ""),
  };
}

// ─── Lines ─────────────────────────────────────────────────────────────────

/** Signs that only ever stand in front of a list item: dots, squares, arrows and ticks. */
export const MARKS =
  "•‣◦⁃∙❖✓✔✦✧\u2190-\u21ff\u25a0-\u25ff\u2794-\u27be\u2b00-\u2bff\uf076\uf0a7\uf0a8\uf0b7\uf0d8\uf0fc";
// Word draws a second-level bullet as the letter "o".
const BULLET_RE = new RegExp(`^(?:[${MARKS}*-]\\s*|[–·]\\s+|o\\s+(?=[A-ZÀ-Þ\\d]))`);
/** A line that says what it lists, such as "Stack: …". */
const LABELLED_RE = /^[A-Za-z][A-Za-z /&'’]{1,24}:(?:\s|$)/;
/** What a company's name may end in. "Co" is one only with a full stop, as "CO" is Colorado. */
export const COMPANY_END = "(?:inc|ltd|llc|llp|lp|pllc|plc|corp|gmbh|pty)\\b|co\\.";
const COMPANY_END_RE = new RegExp(`\\b(?:${COMPANY_END})\\.?$`, "i");
/** Whether the full stop at the end belongs to a name: "ACME INC.", "Washington, D.C." */
const endsInName = (line: string) => COMPANY_END_RE.test(line) || /\b[A-Z]\.$/.test(line);

export const isBullet = (line: string) => BULLET_RE.test(line);
export const stripBullet = (line: string) =>
  line.replace(BULLET_RE, "").replace(/\s+/g, " ").trim();

/** A sentence or part of a paragraph, as against a line that names something. */
export function isProse(line: string): boolean {
  const words = wordCount(line);
  const ended = /[.!?]$/.test(line) && !(words < 10 && endsInName(line));
  const date = LAST_DATE_RE.exec(line);
  const namesDate = date && !LEADS_INTO_DATE_RE.test(line.slice(0, date.index));
  if (!ended && (findRange(line) || namesDate)) return false;
  if (ended) return words >= 3;
  // Most words of a long title start with a capital, and few of a sentence do.
  const capitals = line.match(/(?<!\S)\p{Lu}/gu)?.length ?? 0;
  return words >= 10 && capitals < words / 2;
}

export interface Line {
  text: string;
  /** The mark in front of a list item. */
  bullet: string;
  /** Whether a blank line stands above. */
  gap: boolean;
  /** Short and shaped like a company, a role, a title or a date, not a sentence or list item. */
  names: boolean;
  dates: Dates | null;
  /** Whether an entry has to start here. */
  starts?: boolean;
}

export const isLabelled = (line: string) => LABELLED_RE.test(line);

/** "2 years 11 months", which says no more than the dates near it. */
const DURATION = "\\(?\\d+ (?:y(?:ea)?rs?|mo(?:nth)?s?)\\b[\\w ]*\\)?";
const DURATION_RE = new RegExp(`^${DURATION}$`);

/** Whether a line only adds to an entry's names: a label or a length of time. */
export const isAside = (line: string) => isLabelled(line) || DURATION_RE.test(line);

/** Whether a line gives only dates: "2015 – 2019", "Graduated: June 2015", "2018 – Present · 6 yrs". */
export const isDateLine = ({ text, dates }: Line) =>
  Boolean(
    dates && (!dates.rest || DURATION_RE.test(dates.rest) || text.startsWith(`${dates.rest}:`))
  );

/** "Dates: 2018 – 2020" */
const DATE_LABEL_RE = /^(?:dates?|duration|period)(?: \(.*?\))?\s*[:|]\s*(?=.*\d{4})/i;
/** The part of a form, such as a Europass CV, that lists what someone did. */
const DUTIES_RE =
  /^(?:main )?(?:activities|duties|responsibilities)(?: and responsibilities)?\s*\|\s*/i;

export function readLines(text: string): Line[] {
  const lines: Line[] = [];
  let gap = false;
  let inDuties = false;
  for (const row of text.split("\n").map((line) => line.trim())) {
    const isDuty = DUTIES_RE.test(row);
    inDuties =
      isDuty || (inDuties && Boolean(row) && !isNameLabel(row) && !DATE_LABEL_RE.test(row));
    const cell = isNameLabel(row) ? row.replace(/^([^:|]+?)\s*\|/, "$1:") : row;
    const plain = cell.replace(isDuty ? DUTIES_RE : DATE_LABEL_RE, "");
    const value = inDuties && !BULLET_RE.test(plain) ? `• ${plain}` : plain;
    if (value) {
      const bullet = BULLET_RE.exec(value)?.[0].trim() ?? "";
      const line = stripBullet(value);
      const isShort =
        !bullet && /\p{L}|\d{4}/u.test(line) && !urlsOnly(line).length && !isProse(line);
      const dates = isShort ? takeDates(line) : null;
      // "Tools: SQL" describes an entry. "Role: Analyst, 2019 – 2021" names one.
      const names = isShort && (!isAside(line) || isNameLabel(line) || Boolean(dates?.endDate));
      lines.push({ text: line, bullet, gap, names, dates });
    }
    gap = !value;
  }
  // Double spacing says nothing about where an entry starts.
  if (lines.slice(1).every((line) => line.gap)) for (const line of lines) line.gap = false;
  return lines;
}

/** A sentence never ends with one of these. */
const OPEN_END_RE = /\s(?:across|and|at|between|by|for|from|in|into|of|on|or|the|to|with)$/;

/**
 * Rejoins a sentence a PDF wrapped: a line in lower case carries on a line that didn't end, and
 * any line carries on one that stops at a word such as "and".
 */
export function unwrap(text: string): string {
  return text
    .split("\n")
    .reduce<string[]>((lines, value) => {
      const line = value.trim();
      const above = lines.at(-1) ?? "";
      const continues = OPEN_END_RE.test(above)
        ? /^[^#\f]/.test(line)
        : /^[a-z]+(?=[\s,.;:!?)]|$)/.test(line) && isUnfinished(above) && wordCount(above) >= 5;
      if (continues && !isBullet(line) && !findUrls(line).length) {
        lines[lines.length - 1] = `${above} ${line}`;
      } else lines.push(line);
      return lines;
    }, [])
    .join("\n");
}

/** Puts a paragraph's lines back together. A new paragraph starts a new line. */
export const joinLines = (lines: readonly string[]): string =>
  lines.filter(Boolean).reduce((text, line) => {
    const above = text.slice(text.lastIndexOf("\n") + 1);
    const wraps = isUnfinished(above) && above.length >= 60;
    return text ? `${text}${wraps ? " " : "\n"}${line}` : line;
  }, "");
