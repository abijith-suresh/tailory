// Shared by the Applications screens and the server: how times and days read.

import { type Day, dayOf, localDay, MONTHS, type NextStep } from "@tailory/core";

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ["year", 365 * 24 * 60 * 60],
  ["month", 30 * 24 * 60 * 60],
  ["week", 7 * 24 * 60 * 60],
  ["day", 24 * 60 * 60],
  ["hour", 60 * 60],
  ["minute", 60],
];

const relative = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

/** "just now", "5 minutes ago", "yesterday": how long ago `iso` was, to the minute. */
export const timeAgo = (iso: string, now = Date.now()) => {
  const seconds = Math.round((Date.parse(iso) - now) / 1000);
  for (const [unit, size] of UNITS) {
    if (Math.abs(seconds) >= size) return relative.format(Math.round(seconds / size), unit);
  }
  return "just now";
};

/**
 * "15 Dec 2026", the one way a date is written, with months as a resume has them. `today` leaves
 * out the year when it is this one.
 */
export const dayText = (day: Day, today?: Day) => {
  const [year = "", month, date] = day.split("-");
  const said = `${Number(date)} ${MONTHS[Number(month) - 1]}`;
  return year === today?.slice(0, 4) ? said : `${said} ${year}`;
};

const DAY_MS = 24 * 60 * 60 * 1000;
const daysBetween = (from: Day, to: Day) =>
  Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);

/**
 * "13 days ago", "yesterday", "today": how long ago a day was, in days for less than two weeks. One
 * still to come here, as it was set where it is later, is today.
 */
export const daysAgo = (day: Day, today: Day) => {
  const days = Math.max(0, daysBetween(day, today));
  if (days < 14) return relative.format(-days, "day");
  const seconds = (days * DAY_MS) / 1000;
  const [unit, size] = UNITS.find(([, size]) => seconds >= size) as (typeof UNITS)[number];
  return relative.format(-Math.round(seconds / size), unit);
};

/** "Tue 6 Jan", "Today": the day of a next step, which says so when it has passed. */
export const stepDayText = (day: Day, today: Day) => {
  const away = daysBetween(today, day);
  if (away === 0) return "Today";
  if (away === 1) return "Tomorrow";
  const weekday = new Date(day).toLocaleDateString("en-GB", { timeZone: "UTC", weekday: "short" });
  // The year only where the day alone could be of another.
  const said = `${weekday} ${dayText(day, Math.abs(away) < 180 ? day : today)}`;
  return away < 0 ? `${said} has passed` : said;
};

/** "Interview, 6 Jan 2026": a next step whole, for a change and a conflict. Empty for none. */
export const stepText = (step: NextStep | null | undefined) => {
  const day = dayOf(step?.at);
  return [step?.text, day && dayText(day)].filter(Boolean).join(", ");
};

/** A next step as one text, to tell the version a page has seen from another. */
export const stepVersion = (step: NextStep | null | undefined) =>
  step ? `${dayOf(step.at) ?? ""} ${step.text}` : "";

/** The day of the date an application was applied for or closed on, for a field. Empty for none. */
export const dayIn = (date: string | null) => dayOf(date) ?? "";

/** The day it is where the person is. */
export const today = () => localDay(new Date());

/** "15 Dec 2026, 16:05": a moment to show in full, where the person is. */
export const fullTime = (iso: string) => {
  const at = new Date(iso);
  const time = at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  return `${dayText(localDay(at))}, ${time}`;
};
