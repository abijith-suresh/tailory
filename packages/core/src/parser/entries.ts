/**
 * Splits a section into its entries. A resume lays out every entry in a section the same way, so
 * this reads the section once for each layout it might have and keeps the reading that leaves the
 * least unexplained.
 */

import {
  type Dates,
  isAside,
  isDateLine,
  type Line,
  readLines,
  takeDates,
  urlsOnly,
} from "./lines.ts";
import { kindOf } from "./names.ts";
import { isCity, isOnlyPlace } from "./places.ts";

/** What each thing a layout doesn't explain costs a reading. */
const COST = {
  /** An entry that names nothing. */
  nameless: 5,
  /** A name under the text of an entry, or a second set of dates in one, and each of the two. */
  stray: 3,
  /** An entry with no dates among dated ones. */
  undated: 1.5,
  /** Dates on another line than in the other entries. */
  datesMoved: 1,
  /** A blank line inside a heading, or none above it when others have one. */
  gap: 1,
  /** A job, degree or post with one name, where two are usual. */
  oneName: 0.5,
  /** Each name more or fewer than the other entries have, up to three. */
  otherNames: 0.3,
};

interface Layout {
  /** The heading line that holds the dates, or -1 in a section without any. */
  datesAt: number;
  /** How many names a heading holds, such as a company, a place and a role. */
  names: number;
}

const LAYOUTS: Layout[] = [0, 1, 2, 3, 4].flatMap((datesAt) =>
  [1, 2, 3, 4, 5, 6].map((names) => ({ datesAt, names }))
);

/** No entry has more short lines than this, so a long section takes no longer per line. */
const MAX_NAMES = 40;

const countNames = ({ text, dates }: Line) =>
  (dates?.rest ?? text).split(/\s*[|,]\s*|\s[·—–-]\s/).filter(Boolean).length;

/** The cheapest way to cut the lines into entries of one layout. */
function cut(lines: readonly Line[], layout: Layout, paired: boolean) {
  const dated = lines.some((line) => line.dates);
  const gapped = lines.some((line, index) => index > 0 && line.names && line.gap);
  // The cheapest reading of the lines before each index, and where its last entry starts.
  const best = [{ cost: 0, start: 0 }];

  for (const [start, first] of lines.entries()) {
    const before = best[start];
    if (!before || (start > 0 && !first.names)) continue;

    let cost = before.cost + (start > 0 && gapped && !first.gap && !first.starts ? COST.gap : 0);
    let short = 0;
    let headings = 0;
    let names = 0;
    let datesAt = -1;
    let inBody = false;
    // Text above the first entry introduces the section.
    let isIntro = start === 0;

    for (let end = start; end < lines.length; end++) {
      const line = lines[end] as Line;
      if (line.names) short += 1;
      if ((line.starts && end > start) || short > MAX_NAMES) break;
      if (datesAt < 0 && isDateLine(line) && (inBody || !line.names)) datesAt = headings;
      else if (!line.names) inBody ||= !isAside(line.text);
      else if (inBody && !(end === start + 2 && isBesideAbout(lines, end)))
        cost += COST.stray * (line.dates?.endDate && datesAt >= 0 ? 2 : 1);
      else {
        if (line.gap && headings > 0) cost += COST.gap;
        if (line.dates && datesAt >= 0) cost += COST.stray;
        else if (line.dates) datesAt = headings;
        headings += 1;
        inBody = false;
        names += countNames(line);
      }

      isIntro &&= !line.names && !line.dates && !line.bullet && !urlsOnly(line.text).length;
      const total = isIntro
        ? 0
        : cost +
          (names ? 0 : COST.nameless) +
          (dated && datesAt < 0 ? COST.undated : 0) +
          (datesAt >= 0 && datesAt !== layout.datesAt ? COST.datesMoved : 0) +
          (paired && names === 1 ? COST.oneName : 0) +
          COST.otherNames * Math.min(3, Math.abs(names - layout.names));
      if (total < (best[end + 1]?.cost ?? Number.POSITIVE_INFINITY)) {
        best[end + 1] = { cost: total, start };
      }
    }
  }

  const entries: Line[][] = [];
  for (let end = lines.length; end > 0; end = best[end]?.start ?? 0) {
    entries.unshift(lines.slice(best[end]?.start, end));
  }
  return { cost: best[lines.length]?.cost ?? 0, entries };
}

/** One entry's lines, sorted by what they are. Every line ends up in exactly one place. */
export interface Entry {
  /** The lines that name it, with its dates taken out. */
  headings: string[];
  /** How many of them stand above its dates, when those have a line of their own, or -1. */
  datesAt: number;
  /** The place that follows the dates: "2018 – 2020 Leeds, United Kingdom". */
  place: string;
  /** Paragraphs, and anything else that is neither a name nor a bullet. */
  notes: string[];
  bullets: string[];
  urls: string[];
  startDate: string;
  endDate: string;
}

/**
 * Whether a line gives the role under a sentence about the company above it: "Northwind", "A
 * software firm of 300 people.", "Analyst". One of the two names has the dates.
 */
function isBesideAbout(lines: readonly Line[], index: number): boolean {
  const [company, about, role, next] = lines.slice(index - 2);
  if (!company?.names || !about || about.names || about.bullet || !role?.names) return false;
  if (company.dates) return !role.dates && Boolean(next && !next.names);
  return Boolean(role.dates || (next && isDateLine(next)));
}

/**
 * Whether a line ends in a place after its dates. It does so above the names, and "2019 – 2021 ·
 * Leeds" does under "Analyst · Northwind", which holds both. A name comes before its dates.
 */
function isPlaceAfterDates(lines: readonly Line[], index: number): boolean {
  const { text = "", dates } = lines[index] ?? {};
  if (!dates?.rest || !text.endsWith(dates.rest)) return false;
  if (!index) return Boolean(lines[1]?.names) && isOnlyPlace(dates.rest);
  const isPair = index === 1 && /\s[|·—–-]\s/.test(lines[0]?.text ?? "");
  return isPair && (isOnlyPlace(dates.rest) || (isCity(dates.rest) && !kindOf(dates.rest)));
}

function readEntry(lines: readonly Line[], paired: boolean): Entry {
  const headings: string[] = [];
  // "Location: Leeds" and the "Graduated" of a date can stand between names.
  const labels: string[] = [];
  const notes: string[] = [];
  const bullets: string[] = [];
  const urls: string[] = [];
  let dates: Dates | null = null;
  let datesAt = -1;
  let place = "";

  for (const [index, line] of lines.entries()) {
    const links = urlsOnly(line.text);
    const isAbout = index === 2 && isBesideAbout(lines, index);
    const aboveBody = (!notes.length || isAbout) && !bullets.length && !urls.length;
    if (line.bullet) bullets.push(line.text);
    else if (links.length) urls.push(...links);
    else if (!dates && isDateLine(line)) {
      dates = line.dates;
      datesAt = headings.length;
      if (dates?.rest) labels.push(dates.rest);
    } else if (paired && !dates && isPlaceAfterDates(lines, index)) {
      dates = line.dates;
      place = dates?.rest ?? "";
    } else if (aboveBody && line.names) {
      headings.push((!dates && line.dates?.rest) || line.text);
      dates ??= line.dates;
    } else if (aboveBody && isAside(line.text)) labels.push(line.text);
    else notes.push(line.text);
  }

  const { startDate = "", endDate = "" } = dates ?? {};
  return {
    headings,
    datesAt,
    place,
    notes: [...labels, ...notes],
    bullets,
    urls,
    startDate,
    endDate,
  };
}

/** The same line, read as the name of an entry whatever its shape. */
const asName = (line: Line): Line => ({ ...line, names: true, dates: takeDates(line.text) });

/**
 * Reads a section's entries. `paired` is for jobs, degrees and posts, which name two things: a
 * company and a role, or a school and a degree.
 */
export function readEntries(text: string, { paired = false } = {}): Entry[] {
  let lines = readLines(text);
  // With no names at all, each line is one, as in a list of citations. Jobs may be named by
  // labels: "Role: Analyst", "Company: Northwind".
  if (!lines.some((line) => line.names && !isDateLine(line))) {
    lines = lines.map((line) => {
      const isText = line.bullet || urlsOnly(line.text).length || (paired && !isAside(line.text));
      return isText ? line : asName(line);
    });
  }

  const readings = LAYOUTS.map((layout) => cut(lines, layout, paired));
  // A section that opens with a list item may be a list of entries, each named by its item.
  const mark = lines[0]?.bullet;
  if (mark) {
    const items = lines.map((line) =>
      line.bullet === mark ? { ...asName(line), bullet: "", starts: true } : line
    );
    readings.push(...LAYOUTS.map((layout) => cut(items, layout, paired)));
  }

  const { entries } = readings.reduce((best, next) => (next.cost < best.cost ? next : best));
  return entries.map((entry) => readEntry(entry, paired));
}
