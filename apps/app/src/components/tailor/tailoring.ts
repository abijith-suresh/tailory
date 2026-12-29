import {
  leavesOutEntry,
  listLines,
  type ResumeSchema,
  type ResumeSectionKey,
  type Rewording,
  SUMMARY_KEY,
  sameText,
} from "@tailory/core";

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

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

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

/**
 * The rewordings once the profile, which said `before`, has `saved` for a line. The application no
 * longer needs words of its own there, unless the person has typed others since.
 */
export function savedToProfile(
  rewordings: readonly Rewording[],
  itemId: string,
  field: string,
  saved: string,
  before: string
): Rewording[] {
  const own = findWording(rewordings, itemId, field);
  const others = rewordings.filter((r) => r !== own);
  return reword(others, itemId, field, own?.text ?? before, saved, true);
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
 * What a section's row in the list says: "1 left out", "Left out", or nothing. It counts entries,
 * and in those that print, their bullets and lists.
 */
export function leftOutNote(
  profile: ResumeSchema,
  excluded: readonly string[],
  key: ResumeSectionKey
): string | undefined {
  if (!hasContent(profile, key)) return undefined;
  if (key === "summary") return excluded.includes(SUMMARY_KEY) ? "Left out" : undefined;
  const entries = (profile[key] ?? []) as { id: string; highlights?: { id: string }[] }[];
  const isOut = (id: string) => excluded.includes(id);
  const printed = entries.filter((entry) => !leavesOutEntry(key, entry, isOut));
  if (printed.length === 0) return "Left out";
  const lines = printed.flatMap((entry) => [...listLines(key, entry), ...(entry.highlights ?? [])]);
  const out = entries.length - printed.length + lines.filter(({ id }) => isOut(id)).length;
  return out === 0 ? undefined : `${out} left out`;
}

export { SUMMARY_KEY };
