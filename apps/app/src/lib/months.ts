/**
 * Resume dates as the profile keeps them: "Mar 2021", a bare year ("2021"), or "Present". Older
 * data and JSON imports can hold "2021-03"; those read the same and are written back as "Mar 2021".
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

/** A date the picker understands: a year, and a month from 0 (or null for the whole year). */
export type MonthValue = { year: number; month: number | null };

/** Reads a stored date. Null for empty, "Present" and anything that isn't a date. */
export function parseMonth(value: string | undefined | null): MonthValue | null {
  const text = (value ?? "").trim();
  let match = /^(\d{4})-(\d{1,2})(?:-\d{1,2})?$/.exec(text);
  if (match) {
    const month = Number(match[2]) - 1;
    return month >= 0 && month < 12 ? { year: Number(match[1]), month } : null;
  }
  match = /^([A-Za-z]{3})[a-z]*\.?\s+(\d{4})$/.exec(text);
  if (match) {
    const month = MONTHS.findIndex((name) => name.toLowerCase() === match?.[1]?.toLowerCase());
    return month >= 0 ? { year: Number(match[2]), month } : null;
  }
  match = /^(\d{4})$/.exec(text);
  return match ? { year: Number(match[1]), month: null } : null;
}

/** Writes a date the way the profile keeps it: "Mar 2021", or "2021" for a whole year. */
export const formatMonth = (value: MonthValue) =>
  value.month === null ? String(value.year) : `${MONTHS[value.month]} ${value.year}`;

export const isPresent = (value: string | undefined | null) =>
  /^(present|current|now)$/i.test((value ?? "").trim());

/** A number that sorts dates in time order: "Present" last, unreadable dates first. */
export function monthRank(value: string | undefined | null): number {
  if (isPresent(value)) return Number.POSITIVE_INFINITY;
  const parsed = parseMonth(value);
  return parsed ? parsed.year * 12 + (parsed.month ?? 0) : Number.NEGATIVE_INFINITY;
}

/** "Mar 2021 – Now", "Mar 2021 – Feb 2022", or one date. Empty when there are none. */
export function dateRange(start?: string, end?: string): string {
  const from = start?.trim() ?? "";
  const to = isPresent(end) ? "Now" : (end?.trim() ?? "");
  if (from && to && from !== to) return `${from} – ${to}`;
  return from || to;
}
