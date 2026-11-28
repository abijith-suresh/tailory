import {
  CONTACT_KEYS,
  contactProfileKey,
  type ResumeBasics,
  type ResumeSchema,
  type ResumeSectionKey,
  type Rewording,
  SUMMARY_KEY,
  sameText,
} from "@tailory/core";

import { countryByCode } from "../../lib/countries";
import { siteFromUrl } from "../../lib/link-site";

// One application's tailoring as the Tailor page holds it, and the pure steps that change it. The
// page applies each step at once and sends the same edit to the server (see TailorEditor).

/** What the page keeps of the application: the job, and how it is tailored. */
export type Tailoring = {
  company: string;
  role: string;
  postingUrl: string;
  jobDescription: string;
  excluded: string[];
  rewordings: Rewording[];
  sectionOrder: ResumeSectionKey[];
  pageTarget: number | null;
  autoFit: boolean;
};

/** One contact detail the resume prints, with the key that leaves it out. */
export type ContactItem = { key: string; label: string; text: string };

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

/** The contact details the profile has, in the order they print: each can be left out. */
export function contactItems(basics: ResumeBasics): ContactItem[] {
  const items: ContactItem[] = [];
  if (text(basics.email))
    items.push({ key: CONTACT_KEYS.email, label: "Email", text: text(basics.email) });
  if (text(basics.phone))
    items.push({ key: CONTACT_KEYS.phone, label: "Phone", text: text(basics.phone) });
  const city = text(basics.location?.city);
  const country = text(basics.location?.countryCode);
  const place = [city, country ? (countryByCode(country)?.name ?? country) : ""]
    .filter(Boolean)
    .join(", ");
  if (place) items.push({ key: CONTACT_KEYS.location, label: "Location", text: place });
  if (text(basics.url)) {
    items.push({ key: CONTACT_KEYS.url, label: "Website", text: shortUrl(text(basics.url)) });
  }
  for (const link of basics.profiles ?? []) {
    const url = text(link.url);
    if (!link.id || !url) continue;
    items.push({
      key: contactProfileKey(link.id),
      label: siteFromUrl(url)?.label ?? (text(link.network) || "Link"),
      text: shortUrl(url),
    });
  }
  return items;
}

/** An address as people read it: no scheme, no "www.", no trailing slash. */
export const shortUrl = (url: string) =>
  url
    .replace(/^https?:\/\//i, "")
    .replace(/^www\./i, "")
    .replace(/\/$/, "");

/** The left-out list with `id` kept (included) or left out. */
export function include(excluded: readonly string[], id: string, included: boolean): string[] {
  const rest = excluded.filter((key) => key !== id);
  return included ? rest : [...rest, id];
}

/**
 * The rewordings with a line worded `wording` for this application. Empty, or the profile's own
 * words, goes back to the profile's wording, as the server does. While `typing`, only the exact
 * profile text does, so a space typed at the end isn't taken back before the next word.
 */
export function reword(
  rewordings: readonly Rewording[],
  itemId: string,
  field: string,
  wording: string,
  profileText: string,
  typing = false
): Rewording[] {
  const others = rewordings.filter((r) => !(r.itemId === itemId && r.field === field));
  const same = typing ? wording === profileText : !wording.trim() || sameText(wording, profileText);
  if (same) return others;
  const existing = rewordings.find((r) => r.itemId === itemId && r.field === field);
  return [
    ...others,
    // Kept as typed, spaces and all, so the box doesn't fight the typing; saving trims it.
    { itemId, field, text: wording, baseText: existing?.baseText ?? profileText },
  ];
}

export const findWording = (rewordings: readonly Rewording[], itemId: string, field: string) =>
  rewordings.find((r) => r.itemId === itemId && r.field === field);

/** The profile has changed since the line was reworded: the rewording may be out of date. */
export const isStale = (rewording: Rewording | undefined, profileText: string) =>
  rewording !== undefined && !sameText(rewording.baseText, profileText);

/** Whether a section has anything to print from the profile. */
export const hasContent = (profile: ResumeSchema, key: ResumeSectionKey) =>
  key === "summary"
    ? Boolean(text(profile.basics.summary))
    : ((profile[key] as unknown[] | undefined)?.length ?? 0) > 0;

/**
 * The order with `key` moved one place up (-1) or down (1) among the sections that print,
 * stepping over empty ones as the server does, or null when it can't move that way.
 */
export function moveSection(
  order: readonly ResumeSectionKey[],
  key: ResumeSectionKey,
  direction: -1 | 1,
  printed: (key: ResumeSectionKey) => boolean
): ResumeSectionKey[] | null {
  const next = [...order];
  const from = next.indexOf(key);
  let to = from + direction;
  while (to >= 0 && to < next.length && !printed(next[to] as ResumeSectionKey)) to += direction;
  if (from < 0 || to < 0 || to >= next.length) return null;
  next.splice(from, 1);
  next.splice(to, 0, key);
  return next;
}

const ORDINALS = ["First", "Second", "Third", "Fourth", "Fifth", "Sixth", "Seventh", "Eighth"];

/** "First section on the page". */
export const placeText = (place: number) =>
  `${ORDINALS[place - 1] ?? `Number ${place}`} section on the page`;

export { SUMMARY_KEY };
