/** Tells a job's company from its role, by the order that all the jobs of a section share. */

import type { Entry } from "./entries.ts";
import { COMPANY_END } from "./lines.ts";
import { kindOf, stripNameLabel } from "./names.ts";
import { isCity, isKnownPlace, isPlace, mayBePlace, splitPlace } from "./places.ts";

/** What a job's heading says, before anyone knows which name is which. */
interface Heading {
  entry: Entry;
  names: [first: string, second: string];
  /** Whether one line holds both names, as in "Analyst — Northwind". */
  isOneLine: boolean;
  /** "Analyst at Northwind" says it all. */
  isPlain: boolean;
  /** The company and the place may be each other. */
  isGuess?: boolean;
  location: string;
  rest: string[];
}

export interface Job {
  entry: Entry;
  name: string;
  position: string;
  location: string;
  rest: string[];
  /** Whether nothing says which of its names is the company. */
  unsure: boolean;
}

/** The order of names on one line, and that of a name above another. */
export interface NameOrder {
  isOneLine: boolean;
  roleFirst: boolean;
  /** Whether some job says the opposite. */
  isMixed: boolean;
}

/** A comma between two names, and not one in brackets or before "Inc", "CORP." or "S.A." */
const COMMA_RE = new RegExp(`, (?!${COMPANY_END}|(?:[a-z]\\.){2}(?:,|$)|[^()]{0,80}\\))`, "i");
/** What else stands between two names on one line. */
const APART_RE = /\s(?:at|@|[|·—–-])\s/;
/** A gap between columns, or the dot that stands for one: "Analyst · Northwind". */
const CELL_RE = /\s+[|·]\s+/;
/** The kind of contract beside a name, as LinkedIn has it: "Northwind · Full-time". */
const CONTRACT_RE =
  /\s+[|·]\s+((?:full|part)[- ]time|permanent|contract|temporary|freelance|seasonal|internship|apprenticeship)(?=\s+[|·]|$)/gi;

/** What the headings of a section have in common. */
interface Shape {
  /** The first line holds both names, and a department or a course stands under it. */
  isPair: boolean;
  /** The line under the dates is the place. */
  isPlaceLast: boolean;
}

/** The two ends of "Lecturer, University of Bergen, Norway", without the place. */
function endsOf(line: string): Heading["names"] {
  const parts = splitPlace(line).name.split(COMMA_RE);
  return [parts[0] ?? "", parts.length > 1 ? (parts.at(-1) ?? "") : ""];
}

/** Moves the kind of contract from an entry's names to its notes. */
function takeContract(entry: Entry): Entry {
  const kinds = entry.headings.flatMap((line) => [...line.matchAll(CONTRACT_RE)]);
  if (!kinds.length) return entry;
  const headings = entry.headings.map((line) => line.replace(CONTRACT_RE, ""));
  return { ...entry, headings, notes: [...kinds.map(([, kind = ""]) => kind), ...entry.notes] };
}

function readShape(entries: readonly Entry[]): Shape {
  const firsts = entries
    .map(({ headings }) => headings[0] ?? "")
    .filter((first) => COMMA_RE.test(first) && !APART_RE.test(first));
  const pairs = firsts.filter((first) => {
    const [a, b] = endsOf(first).map(kindOf) as [number, number];
    return a * b < 0;
  });
  const under = entries.flatMap(({ headings, datesAt }) => headings[datesAt] ?? []);
  return {
    isPair: pairs.length > 0 && pairs.length * 2 >= firsts.length,
    isPlaceLast: under.length > 0 && under.filter(isPlace).length * 2 > under.length,
  };
}

function readHeading(entry: Entry, cities: Set<string>, shape: Shape): Heading {
  const { datesAt } = entry;
  const datesUnderName = datesAt === 1;
  const [first = "", ...others] = entry.headings;
  if (shape.isPair && COMMA_RE.test(first) && !APART_RE.test(first)) {
    const names: Heading["names"] = [first, ""];
    const place = others.find((line) => isPlace(line)) ?? "";
    const rest = others.filter((line) => line !== place);
    return { entry, names, isOneLine: true, isPlain: false, location: place, rest };
  }
  const rows = [first, ...others].map((line) => line.split(CELL_RE));
  // A place on its own under a line with both names: "Analyst, Northwind" and "Portland, OR".
  const isPair = APART_RE.test(first);
  const at = rows.findIndex(([cell = "", ...more], index) => {
    if (!index || more.length) return false;
    if (shape.isPlaceLast && index === datesAt && isPlace(cell)) return true;
    if (!(isPair || first.includes(", "))) return false;
    // "Harborview Hospital, Portland, OR" under "Nurse, Intensive Care" names the company too.
    const { name, place } = splitPlace(cell);
    return cities.has(cell) || (isKnownPlace(cell) && (!place || isPair || cities.has(name)));
  });
  const [alone] = at > 0 ? rows.splice(at, 1).flat() : [];
  // "Zalando SE — Berlin, Germany"
  const dashed = first.split(/\s+[—–-]\s+/);
  if (dashed.length === 2 && isPlace(dashed[1] ?? "")) rows[0] = dashed;

  const cells = rows.flat();
  const hasNames = rows.length === 1 || cells.length > 2 || dashed.length === 2;
  // A name beside another, when a role and a company are there without it: "Northwind | Leeds".
  const pair = rows.find((row) => row.length > 1) ?? [];
  const town = pair
    .slice(1)
    .findLast((cell) => !kindOf(cell) && (isCity(cell) || mayBePlace(cell)));
  const isSpare = cells.length === 3 && cells.filter((cell) => kindOf(cell) > 0).length < 2;
  const placed = cells.slice(1).findLast((cell) => isPlace(cell) || cities.has(cell));
  const place = hasNames && (placed || (isSpare && town));
  // "Analyst | Leeds" over "Northwind" looks the same as "Analyst | Northwind" over "Leeds".
  const isGuess = Boolean(
    town && place === town && !placed && rows.length > 1 && kindOf(pair[0] ?? "") > 0
  );
  // "The Copper Pan, Bristol, UK" beside a role is no place, but a name with one.
  let location =
    entry.place || alone || (place && (cells.length > 2 || !splitPlace(place).place) ? place : "");
  const left = rows.map((row) => row.filter((cell) => cell !== location)).filter((r) => r.length);

  /** Takes the place a name ends with, when the job has none yet. */
  const named = (text: string) => {
    const { name, place } = splitPlace(text);
    if (!place || location) return text;
    location = place;
    return name;
  };

  // One line, or one with the dates right under it, holds both names.
  if (left.length === 1 || datesUnderName || (left[0]?.length ?? 0) > 1) {
    const [line = "", ...more] = (left[0] ?? []).flatMap((cell) => cell.split(/\s+[—–-]\s+/));
    const below = left.slice(1).map((row) => row.join(" | "));
    const [, role, company] = /^(\p{Lu}.*?)\s+(?:@|at)\s+(\p{Lu}.*)$/u.exec(line) ?? [];
    if (role && company) {
      const names: Heading["names"] = [role, named(company)];
      return { entry, names, isOneLine: true, isPlain: true, location, rest: [...more, ...below] };
    }
    const [other, ...rest] = more;
    if (other) {
      const names: Heading["names"] = [named(line), named(other)];
      const isPlain = false;
      return {
        entry,
        names,
        isOneLine: true,
        isPlain,
        isGuess,
        location,
        rest: [...rest, ...below],
      };
    }
  }
  const [name = "", ...below] = left.flat();
  // A line about the company may stand between the names: "A logistics software firm".
  const isOther = (line: string) => kindOf(line) * (kindOf(name) || -1) < 0;
  const other = below.find(isOther) ?? below[0] ?? "";
  const rest = below.filter((line) => line !== other);
  const names: Heading["names"] = other ? [named(name), named(other)] : [name, ""];
  return { entry, names, isOneLine: false, isPlain: false, isGuess, location, rest };
}

/** How much more the first name reads as a role than the second. */
const lean = ([first, second]: Heading["names"], headline: string) =>
  roleScore(first, headline) - roleScore(second, headline);

/** What the words of a name say, or else whether the headline is made of them. */
function roleScore(name: string, headline: string): number {
  const words = (text: string): string[] => text.toLowerCase().match(/\p{L}{3,}/gu) ?? [];
  // The headline may name the company too: "Data Scientist at Orchard Bank".
  const known = words(headline.replace(/\s(?:at|@)\s.*/, ""));
  const own = words(name);
  const isInHeadline = own.length > 0 && own.every((word) => known.includes(word));
  return kindOf(name) || Number(isInHeadline);
}

/** What the rest of the resume says that helps to read a job. */
export interface Context {
  headline: string;
  cities: Set<string>;
}

/**
 * "Analyst, Northwind" as two names, when the words say which is which. Under "Northwind" on a
 * line above, "Director, Claims" is one. A third part belongs to the role: "Nurse, Intensive
 * Care, Harborview".
 */
function splitCommas(headings: Heading[], { headline, cities }: Context, known?: NameOrder) {
  const isStacked = headings.some(({ names, isOneLine }) => names[1] && !isOneLine);
  // "Nurse, Harborview Hospital, Tring": one company in the middle, and the last parts are towns.
  const middle = headings
    .map(({ names }) => (names[1] ? [] : names[0].split(COMMA_RE)))
    .filter((parts) => parts.length > 2)
    .reduce((sum, parts) => sum + kindOf(parts.at(-1) ?? "") - kindOf(parts.at(-2) ?? ""), 0);
  const single = headings
    .filter(({ names }) => !names[1] && names[0].includes(", "))
    .map((heading) => {
      const { name, place } = heading.location
        ? { name: heading.names[0], place: heading.location }
        : splitPlace(heading.names[0]);
      const parts = name.split(COMMA_RE);
      const last = parts.at(-1) ?? "";
      const isTown =
        cities.has(last) || (middle > 0 && parts.length > 2 && isCity(last) && !kindOf(last));
      const location = !place && parts.length > 1 && isTown ? (parts.pop() ?? "") : place;
      const ends: Heading["names"] = [parts[0] ?? "", parts.at(-1) ?? ""];
      const isPair = parts.length > 1 && !(isStacked && roleScore(ends[1], headline) >= 0);
      return { heading, parts, isPair, ends, location };
    });
  const order =
    single.reduce((sum, { isPair, ends }) => sum + (isPair ? lean(ends, headline) : 0), 0) ||
    (known ? (known.roleFirst ? 1 : -1) : 0);
  return headings.map((heading): Heading => {
    const { parts = [], isPair, location = "" } = single.find((s) => s.heading === heading) ?? {};
    if (!parts.length) return heading;
    if (!order || !isPair) return { ...heading, names: [parts.join(", "), ""], location };
    const cut = order < 0 ? 1 : parts.length - 1;
    const names: Heading["names"] = [parts.slice(0, cut).join(", "), parts.slice(cut).join(", ")];
    return { ...heading, names, isOneLine: true, location };
  });
}

/** A part of a company, which stands before a town as a town does before its region. */
const DIVISION_RE = /\b(?:unit|division|branch|section|directorate|team|wing|campus)\b/i;

/**
 * "Larch Insurance, Denver, Colorado" as a company and its place. No word says that Colorado is a
 * region, so most jobs have to end that way.
 */
function takePlaces(jobs: Job[], cities: Set<string>): Job[] {
  const split = (line: string) => {
    const known = splitPlace(line);
    const parts = line.split(COMMA_RE);
    const ends = parts.slice(-2);
    const mayEnd =
      parts.length > 2 &&
      mayBePlace(ends.join(", ")) &&
      // "Barclays, Risk, London" ends in a town.
      !cities.has(ends[1] ?? "") &&
      !ends.some((part) => kindOf(part) || DIVISION_RE.test(part));
    if (known.place || !mayEnd) return known;
    return { name: parts.slice(0, -2).join(", "), place: ends.join(", ") };
  };
  const named = jobs.filter(({ name }) => name);
  const placed = named.filter(({ name, entry }) =>
    entry.headings.some((line) => line.startsWith(name) && split(line).place)
  );
  if (placed.length < 2 || placed.length * 2 <= named.length) return jobs;
  return jobs.map((job) => {
    const { name, place } = split(job.name);
    return place && !job.location ? { ...job, name, location: place } : job;
  });
}

/** Work done for nobody else, which no company above it takes in. */
const FREELANCE_RE = /\b(?:freelance|self-employed|independent|contract)/i;

/**
 * Gives a role that stands under another at one company that company's name, and leaves out the
 * line above them that only names it.
 */
function shareCompanies(jobs: Job[]): Job[] {
  const shared: Job[] = [];
  let isGroup = false;
  for (const [index, job] of jobs.entries()) {
    const next = jobs[index + 1];
    const isNextCompany = Boolean(
      job.entry.startDate && next && !next.name && next.position && covers(job.entry, next.entry)
    );
    const above = shared.at(-1);
    const isTitle = Boolean(
      above && !above.position && !above.entry.bullets.length && covers(above.entry, job.entry)
    );
    // Among roles at one company, a name on its own is a role, if no word in it says so.
    const role: string = job.name
      ? job.unsure && !job.position && !isNextCompany && (isTitle || isGroup)
        ? job.name
        : ""
      : job.position;
    isGroup = Boolean(above?.name && role && !FREELANCE_RE.test(role));
    if (!above || !isGroup) {
      shared.push(job);
      continue;
    }
    if (isTitle) shared.pop();
    const { notes, urls } = isTitle ? above.entry : { notes: [], urls: [] };
    const total = isTitle ? unseenTime(above.entry, jobs.slice(index)) : [];
    shared.push({
      ...job,
      name: above.name,
      position: role,
      location: job.location || above.location,
      rest: [...total, ...(isTitle ? above.rest : []), ...notes, ...job.rest],
      entry: { ...job.entry, urls: [...urls, ...job.entry.urls] },
    });
  }
  return shared;
}

/** The time at a company, when its roles don't add up to it. */
function unseenTime({ startDate, endDate }: Entry, roles: Job[]): string[] {
  const seen = roles.flatMap(({ entry }) => [entry.startDate, entry.endDate]);
  const isSeen = [startDate, endDate].every((date) => !date || seen.includes(date));
  return isSeen ? [] : [[startDate, endDate].filter(Boolean).join(" – ")];
}

const yearOf = (date: string) => Number(/\d{4}/.exec(date)?.[0] ?? Number.POSITIVE_INFINITY);

/** Whether the time at a company takes in that in a role, so that nothing is lost without it. */
const covers = (company: Entry, role: Entry) =>
  !company.startDate ||
  (yearOf(company.startDate) <= yearOf(role.startDate) &&
    yearOf(company.endDate) >= yearOf(role.endDate));

/**
 * Names the company and the role of each job. A line usually puts the role first, and two lines
 * the company. `orders` is what another section showed, for one that shows nothing itself. A job
 * is `unsure` when nothing tells its company from its role.
 */
export function readJobs(read: readonly Entry[], context: Context, orders: NameOrder[] = []) {
  const entries = read.map(takeContract);
  const shape = readShape(entries);
  const headings = splitCommas(
    entries.map((entry) => readHeading(entry, context.cities, shape)),
    context,
    orders.find((order) => order.isOneLine)
  );
  const found: NameOrder[] = [];
  for (const isOneLine of [true, false]) {
    const leans = headings
      .filter((h) => h.isOneLine === isOneLine && h.names[1] && !h.isPlain)
      .map((heading) => lean(heading.names, context.headline));
    const order = leans.reduce((sum, each) => sum + each, 0);
    const known = orders.find((other) => other.isOneLine === isOneLine);
    if (order) {
      const isMixed = leans.some((each) => each * order < 0);
      found.push({ isOneLine, roleFirst: order > 0, isMixed });
    } else if (known) found.push(known);
  }

  const jobs = headings.map((heading): Job => {
    const { entry, names, isOneLine, isPlain, isGuess, location, rest } = heading;
    const [first, second] = names;
    const order = found.find((other) => other.isOneLine === isOneLine);
    const own = lean(names, context.headline);
    const isCertain = isPlain || Math.abs(own) === 2 || (own !== 0 && (!second || !order));
    const roleFirst =
      isPlain ||
      (isCertain || (own !== 0 && order?.isMixed)
        ? own > 0
        : (order?.roleFirst ?? (isOneLine && Boolean(second))));
    const isFollowed = Boolean(
      second && order && (!order.isMixed || (own > 0 === order.roleFirst && own !== 0))
    );
    const [name = "", position = ""] = (roleFirst ? [second, first] : names).map(stripNameLabel);
    return {
      entry,
      name,
      position,
      location,
      rest,
      unsure: Boolean(first) && (isGuess || (!isCertain && !isFollowed)),
    };
  });
  return { jobs: shareCompanies(takePlaces(jobs, context.cities)), orders: found };
}
