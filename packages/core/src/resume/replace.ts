import { ENTRY_SECTIONS, type EntrySection } from "../applications/items.ts";
import type { ResumeHighlight, ResumeProfile, ResumeSchema } from "../types/resume.ts";
import { createId } from "./ids.ts";
import { exportEntry } from "./json.ts";
import { normalizeResume } from "./normalize.ts";

type EntryOf<S extends EntrySection> = NonNullable<ResumeSchema[S]>[number];
type Entry = { id: string; highlights?: ResumeHighlight[] };

/** What names an entry. Two with the same name are told apart by their dates. */
const NAMED_BY: { [S in EntrySection]: readonly (keyof EntryOf<S>)[] } = {
  work: ["name", "position"],
  volunteer: ["organization", "position"],
  education: ["institution", "studyType", "area"],
  awards: ["title", "awarder"],
  certificates: ["name", "issuer"],
  publications: ["name", "publisher"],
  skills: ["name"],
  languages: ["language"],
  interests: ["name"],
  references: ["name"],
  projects: ["name"],
};

/** What two items must share to be the same one, or null for an item it can't tell. */
type Key<T> = (item: T) => string | null;

const entriesOf = (resume: ResumeSchema, section: EntrySection) =>
  (resume[section] ?? []) as Entry[];

/** `key`, for items that are the only one with theirs both before and after. */
const onlyOne = <T>(key: Key<T>, current: readonly T[], next: readonly T[]): Key<T> => {
  const repeated = new Set<string | null>();
  for (const items of [current, next]) {
    const seen = new Set<string | null>();
    for (const item of items) {
      const value = key(item);
      if (seen.has(value)) repeated.add(value);
      seen.add(value);
    }
  }
  return (item) => (repeated.has(key(item)) ? null : key(item));
};

/**
 * Pairs each item of `next` with the one of `current` it is, by the first key they share. Items
 * with the same key pair up in order.
 */
const pair = <T>(current: readonly T[], next: readonly T[], keys: readonly Key<T>[]) => {
  const pairs = new Map<T, T>();
  const paired = new Set<T>();
  for (const key of keys) {
    const waiting = new Map<string, T[]>();
    for (const item of current) {
      const value = key(item);
      if (paired.has(item) || value === null) continue;
      waiting.set(value, [...(waiting.get(value) ?? []), item]);
    }
    for (const item of next) {
      const value = key(item);
      const match = pairs.has(item) || value === null ? undefined : waiting.get(value)?.shift();
      if (!match) continue;
      pairs.set(item, match);
      paired.add(match);
    }
  }
  return pairs;
};

const pairEntries = (section: EntrySection, current: readonly Entry[], next: readonly Entry[]) => {
  const name: Key<Entry> = (entry) => {
    const values = NAMED_BY[section].map((field) => (entry as Record<string, unknown>)[field]);
    // A plain list of skills is a group without a name, and it is the same one while there is one.
    return values.some(Boolean) || section === "skills" ? JSON.stringify(values) : null;
  };
  const dateOf = (entry: Entry) => {
    const { startDate, date, releaseDate, endDate } = exportEntry(entry);
    return startDate ?? date ?? releaseDate ?? endDate;
  };
  const nameAndDate: Key<Entry> = (entry) => {
    const named = name(entry);
    return named && JSON.stringify([named, dateOf(entry)]);
  };
  // By here two dates under one name are different ones: another stint, not the same entry.
  const dated = (entries: readonly Entry[]) => new Set(entries.filter(dateOf).map(name));
  const [before, after] = [dated(current), dated(next)];
  const nameWithoutDate: Key<Entry> = (entry) => {
    const named = name(entry);
    return before.has(named) && after.has(named) ? null : named;
  };
  return pair(current, next, [
    (entry) => entry.id,
    (entry) => JSON.stringify(exportEntry(entry)),
    onlyOne(nameAndDate, current, next),
    onlyOne(nameWithoutDate, current, next),
  ]);
};

/** The dates of `current` that `next` has too, spelled as they were: Mar 2022, not 2022-03. */
const sameDates = (current: Entry, next: Entry) => {
  const [was, now] = [exportEntry(current), exportEntry(next)];
  return Object.fromEntries(
    Object.entries(current).filter(([field]) => /date$/i.test(field) && was[field] === now[field])
  );
};

/**
 * `next` as the profile that replaces `current`, normalized. Entries, bullets and links that are
 * the same keep their ids, so applications keep what they leave out and reword. A resume without
 * a section order, as any file is, keeps the profile's.
 */
export function replaceResume(current: ResumeSchema, next: ResumeSchema): ResumeSchema {
  const resume = normalizeResume({
    ...next,
    sectionOrder: next.sectionOrder ?? current.sectionOrder,
  });

  const entries = new Map<Entry, Entry>();
  for (const section of ENTRY_SECTIONS) {
    const pairs = pairEntries(section, entriesOf(current, section), entriesOf(resume, section));
    for (const [entry, match] of pairs) entries.set(entry, match);
  }

  const entryOf = new Map<ResumeHighlight, string | undefined>();
  const bulletsOf = (from: ResumeSchema, idOf: (entry: Entry) => string | undefined) =>
    ENTRY_SECTIONS.flatMap((section) => entriesOf(from, section)).flatMap((entry) => {
      for (const bullet of entry.highlights ?? []) entryOf.set(bullet, idOf(entry));
      return entry.highlights ?? [];
    });
  const bulletsBefore = bulletsOf(current, (entry) => entry.id);
  const bulletsAfter = bulletsOf(resume, (entry) => entries.get(entry)?.id);
  const bullets = pair(bulletsBefore, bulletsAfter, [
    (bullet) => bullet.id,
    (bullet) => {
      const entryId = entryOf.get(bullet);
      return entryId ? JSON.stringify([entryId, bullet.text]) : null;
    },
    onlyOne((bullet) => bullet.text, bulletsBefore, bulletsAfter),
  ]);

  const links = pair(current.basics.profiles ?? [], resume.basics.profiles ?? [], [
    (link: ResumeProfile) => link.id,
    (link: ResumeProfile) => link.url || JSON.stringify([link.network, link.username]),
  ]);

  const matches = new Map<{ id: string }, { id: string }>([...entries, ...bullets, ...links]);
  const used = new Set([...matches.values()].map((item) => item.id));
  /** Gives an item its match's id. A new item keeps its own, unless something else has it. */
  const withId = <T extends { id: string }>(item: T): T => {
    const match = matches.get(item);
    const id = match?.id ?? (used.has(item.id) ? createId() : item.id);
    used.add(id);
    return { ...item, id };
  };

  const replaced: ResumeSchema = {
    ...resume,
    basics: { ...resume.basics, profiles: resume.basics.profiles?.map(withId) },
  };
  for (const section of ENTRY_SECTIONS) {
    const sectionEntries = entriesOf(resume, section).map((entry) => {
      const match = entries.get(entry);
      // An entry sent with its id says what its dates are; one read from a file only repeats them.
      const matchedWithoutId = match && match.id !== entry.id;
      return {
        ...withId(entry),
        ...(matchedWithoutId && sameDates(match, entry)),
        ...(entry.highlights && { highlights: entry.highlights.map(withId) }),
      };
    });
    Object.assign(replaced, { [section]: sectionEntries });
  }
  return replaced;
}
