/** Tells a job's company from its role, by the order that all the jobs of a section share. */

import type { Entry } from "./entries.ts";
import { isKnownPlace, isPlace, splitPlace } from "./places.ts";

/** What a job's heading says, before anyone knows which name is which. */
interface Heading {
  entry: Entry;
  names: [first: string, second: string];
  /** Whether one line holds both names, as in "Analyst — Northwind". */
  isOneLine: boolean;
  /** "Analyst at Northwind" says it all. */
  isPlain: boolean;
  location: string;
  rest: string[];
}

export interface Job {
  entry: Entry;
  name: string;
  position: string;
  location: string;
  rest: string[];
}

/** The order of names on one line, and that of a name above another. */
export interface NameOrder {
  isOneLine: boolean;
  roleFirst: boolean;
}

function readHeading(entry: Entry, cities: Set<string>): Heading {
  const { headings, datesUnderName } = entry;
  const [first = "", ...others] = headings;
  const rows = [first, ...others].map((line) => line.split(/\s+\|\s+/));
  // A place on its own under a line with both names: "Analyst, Northwind" and "Portland, OR".
  const isPair = /\s(?:at|@|[|—–-])\s/.test(first);
  const at = rows.findIndex(([cell = "", ...more], index) => {
    if (!index || more.length || !(isPair || first.includes(", "))) return false;
    // "Harborview Hospital, Portland, OR" under "Nurse, Intensive Care" names the company too.
    const { name, place } = splitPlace(cell);
    return cities.has(cell) || (isKnownPlace(cell) && (!place || isPair || cities.has(name)));
  });
  const [alone] = at > 0 ? rows.splice(at, 1).flat() : [];
  const [top = [], second = []] = rows;
  // "Zalando SE — Berlin, Germany"
  const dashed = first.split(/\s+[—–-]\s+/);
  if (dashed.length === 2 && isPlace(dashed[1] ?? "")) rows[0] = dashed;

  // Beside the one name on the other line stands the place. Elsewhere it has to name its region.
  const cells = rows.flat();
  const two = top.length === 2 ? top : second;
  const isBeside = second.length > 0 && top.length + second.length === 3 && !datesUnderName;
  const beside = (isBeside && /^\p{Lu}/u.test(two[1] ?? "") && two[1]) || "";
  const hasNames = rows.length === 1 || cells.length > 2 || dashed.length === 2;
  const known = hasNames ? cells.slice(1).findLast(isPlace) : "";
  let location = alone || (isPlace(beside) ? beside : known || beside) || "";
  // "The Copper Pan, Bristol, UK" beside a role is no place, but a name with one.
  if (!alone && cells.length < 3 && splitPlace(location).place) location = "";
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
      return { entry, names, isOneLine: true, isPlain: false, location, rest: [...rest, ...below] };
    }
  }
  const [name = "", other = "", ...rest] = left.flat();
  const names: Heading["names"] = other ? [named(name), named(other)] : [name, ""];
  return { entry, names, isOneLine: false, isPlain: false, location, rest };
}

const COMPANY_RE = /\b(?:Inc|Ltd|LLC|LLP|GmbH|AG|PLC|Corp|Limited)\b/;

/**
 * How much a name reads as a role: it shares a word with the headline, or it says who does
 * something, as "Analyst" and "Teacher" do.
 */
function roleScore(name: string, headline: string): number {
  if (COMPANY_RE.test(name)) return 0;
  const words = (text: string) => text.toLowerCase().match(/\p{L}{4,}/gu) ?? [];
  const known = new Set(words(headline));
  if (words(name).some((word) => known.has(word))) return 2;
  // The word that says what it is comes before "of", a comma or a level: "Director of Sales".
  const [head = ""] = name.split(/,|\s(?:of|for|in|to)\s|\s+[–—(|-]|\s+(?:[IVX]+|\d+)$/);
  return Number(/\p{L}{2}(?:er|or|ist|yst|ant|ian|ern|ee)$/iu.test(head.trim()));
}

/** How much more the first names read as roles than the second. */
const lean = (names: Heading["names"][], headline: string) =>
  names.reduce((sum, [a, b]) => sum + roleScore(a, headline) - roleScore(b, headline), 0);

/** What the rest of the resume says that helps to read a job. */
export interface Context {
  headline: string;
  cities: Set<string>;
}

/**
 * "Analyst, Northwind" as two names, when most headings like it have two parts and an order is
 * known. A third part belongs to the role: "Nurse, Intensive Care, Harborview".
 */
function splitCommas(headings: Heading[], { headline, cities }: Context, isKnown: boolean) {
  const single = headings
    .filter(({ names }) => !names[1] && names[0].includes(", "))
    .map((heading) => {
      const { name, place } = splitPlace(heading.names[0]);
      const parts = name.split(/, (?!(?:Inc|Ltd|LLC|LLP)\b)/);
      const city = parts.length > 2 && cities.has(parts.at(-1) ?? "") ? parts.pop() : "";
      return { heading, parts, location: heading.location || place || city || "" };
    });
  if (single.filter(({ parts }) => parts.length === 2).length * 2 < single.length) return headings;
  const order = lean(
    single.map(({ parts }) => [parts[0] ?? "", parts.at(-1) ?? ""]),
    headline
  );
  if (Math.abs(order) * 2 < single.length && !isKnown) return headings;
  return headings.map((heading): Heading => {
    const { parts = [], location = "" } = single.find((one) => one.heading === heading) ?? {};
    if (parts.length < 2) return heading;
    const cut = order < 0 ? 1 : parts.length - 1;
    const names: Heading["names"] = [parts.slice(0, cut).join(", "), parts.slice(cut).join(", ")];
    return { ...heading, names, isOneLine: true, location };
  });
}

/**
 * Names the company and the role of each job. A line usually puts the role first, and two lines
 * the company. `orders` is what another section showed, for one that shows nothing itself.
 */
export function readJobs(entries: readonly Entry[], context: Context, orders?: NameOrder[]) {
  const isKnown = Boolean(orders?.some((order) => order.isOneLine));
  const headings = splitCommas(
    entries.map((entry) => readHeading(entry, context.cities)),
    context,
    isKnown
  );
  const found: NameOrder[] = [];
  let isUnsure = false;

  for (const isOneLine of [true, false]) {
    const alike = headings.filter(
      (heading) => heading.isOneLine === isOneLine && heading.names[1] && !heading.isPlain
    );
    if (!alike.length) continue;
    const names = alike.map((heading) => heading.names);
    // How much speaks for the usual order, or against it when negative.
    const order = lean(names, context.headline) * (isOneLine ? 1 : -1);
    const known = orders?.find((other) => other.isOneLine === isOneLine)?.roleFirst;
    const isOther = -order * 3 >= alike.length && order < 0;
    if (order <= 0 && -order < Math.max(2, alike.length / 2) && known === undefined)
      isUnsure = true;
    const roleFirst = isOther ? !isOneLine : order > 0 ? isOneLine : (known ?? isOneLine);
    found.push({ isOneLine, roleFirst });
  }

  const jobs = headings.map(({ entry, names, isOneLine, isPlain, location, rest }): Job => {
    const [first, second] = names;
    const order = found.find((other) => other.isOneLine === isOneLine);
    const roleFirst = isPlain || (Boolean(second) && Boolean(order?.roleFirst));
    const [name, position] = roleFirst ? [second, first] : [first, second];
    return { entry, name, position, location, rest };
  });
  return { jobs, orders: found, isUnsure };
}
