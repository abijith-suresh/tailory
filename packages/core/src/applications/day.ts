/**
 * The dates an application was applied for and closed on, and the day of its next step, are days of
 * the person's calendar, not moments. A day is kept as its midnight in UTC,
 * "2026-12-15T00:00:00.000Z", and reads the same wherever it is read. Any other time is a moment,
 * which earlier builds kept for a move on the board: its day is the one it had here.
 */

/** A day, as "2026-12-15". */
export type Day = string;

const MIDNIGHT = "T00:00:00.000Z";

/** The day it is here at `moment`. */
export function localDay(moment: Date): Day {
  const [year, month, day] = [moment.getFullYear(), moment.getMonth() + 1, moment.getDate()];
  return [
    String(year).padStart(4, "0"),
    ...[month, day].map((n) => String(n).padStart(2, "0")),
  ].join("-");
}

/** The day of a date that is kept or given. Null for one that isn't a date, such as 30 February. */
export function dayOf(date: string | null | undefined): Day | null {
  const text = date?.trim() ?? "";
  const time = Date.parse(text);
  if (Number.isNaN(time)) return null;
  const [day] = /^\d{4}-\d\d-\d\d(?=$|T)/.exec(text) ?? [];
  // The clock takes 30 February for 2 March.
  if (day && !new Date(`${day}${MIDNIGHT}`).toISOString().startsWith(day)) return null;
  const moment = new Date(time);
  return moment.toISOString().endsWith(MIDNIGHT)
    ? moment.toISOString().slice(0, -MIDNIGHT.length)
    : localDay(moment);
}

/** A day as it is kept. */
export const keptDay = (day: Day): string => `${day}${MIDNIGHT}`;
