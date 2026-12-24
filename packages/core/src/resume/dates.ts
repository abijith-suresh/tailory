/**
 * The one reader of resume dates. A date is stored as typed or imported ("Mar 2021", "2021-03",
 * "2021-03-15", "2021", "Present") and only read here: to print, sort, export and pick.
 */

export const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

export const PRESENT = "Present";

/** A year, and a month from 0 (or null for the whole year). */
export type MonthValue = { year: number; month: number | null };

const FULL_MONTHS = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];

/** 0 for "jan" or "January", -1 for a word that isn't a month. */
const monthOfName = (name: string) => {
  const word = name.toLowerCase();
  if (word === "sept") return 8;
  return FULL_MONTHS.findIndex((full) => word === full || word === full.slice(0, 3));
};

const month = (year: string | undefined, index: number): MonthValue | null =>
  index >= 0 && index < 12 ? { year: Number(year), month: index } : null;

/** Reads a date. Null for empty, "Present" and anything that isn't a date. */
export function parseMonth(value: string | undefined | null): MonthValue | null {
  const text = (value ?? "").trim();
  let match = /^(\d{4})-(\d{1,2})(?:-\d{1,2}(?:T.*)?)?$/.exec(text);
  if (match) return month(match[1], Number(match[2]) - 1);
  match = /^(\d{1,2})\/(\d{4})$/.exec(text);
  if (match) return month(match[2], Number(match[1]) - 1);
  match = /^([A-Za-z]+)\.?\s*,?\s*(\d{4})$/.exec(text);
  if (match) return month(match[2], monthOfName(match[1] ?? ""));
  return /^\d{4}$/.test(text) ? { year: Number(text), month: null } : null;
}

/** "Mar 2021", or "2021" for a whole year. */
export const formatMonth = (value: MonthValue) =>
  value.month === null ? String(value.year) : `${MONTHS[value.month]} ${value.year}`;

export const isPresent = (value: string | undefined | null) =>
  /^(present|current|now)$/i.test((value ?? "").trim());

/** A date as it prints. Text that can't be read prints as written. */
const printed = (value: string | undefined) => {
  if (isPresent(value)) return PRESENT;
  const parsed = parseMonth(value);
  return parsed ? formatMonth(parsed) : (value?.trim() ?? "");
};

/** "Mar 2021 – Present", or the one date there is. */
export function formatDateRange(start?: string, end?: string): string | undefined {
  const from = printed(start);
  const to = printed(end);
  if (from && to && from !== to) return `${from} – ${to}`;
  return from || to || undefined;
}

/** A number that sorts dates in time order: what goes on last, unreadable dates first. */
export function monthRank(value: string | undefined | null): number {
  // "Till date" and "Ongoing" print as written, and sort as "Present" does.
  if (isPresent(value) || /^(?:(?:till|to) (?:date|now)|ongoing)$/i.test((value ?? "").trim())) {
    return Number.POSITIVE_INFINITY;
  }
  const parsed = parseMonth(value);
  return parsed ? parsed.year * 12 + (parsed.month ?? 0) : Number.NEGATIVE_INFINITY;
}
