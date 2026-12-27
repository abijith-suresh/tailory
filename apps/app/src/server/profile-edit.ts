import {
  ENTRY_SECTIONS,
  type EntrySection,
  importJsonResumeDocument,
  indexProfileItems,
  normalizeResume,
  normalizeSectionOrder,
  type ResumeBasics,
  type ResumeSchema,
  type ResumeSectionKey,
  replaceResume,
} from "@tailory/core";
import { z } from "zod";

import { type SectionSpec, sectionSpec, sortEntries } from "../components/profile/sections";
import { sameJson } from "../lib/edits";
import { Problem } from "../shared/runtime";
import {
  bulletChangeInput,
  checkResume,
  entryChangeInput,
  hasBullets,
  inPlainWords,
  newEntryInput,
} from "./profile-input";

// The edits `profile update` makes, as one pure step: replace the whole profile, merge fields
// into `basics`, add entries and bullets, change entries and bullets by id, and remove them by
// id. The command writes the result in one transaction, so either every edit lands or none does.

const refused = (
  message: string,
  action = "Run `tailory help profile update` for what it takes."
) => new Problem("input", message, action);

export type ProfileAdd =
  | { section: EntrySection; entry: Record<string, unknown> }
  | { entryId: string; bullet: string };

export type ProfileEdit = {
  /** A whole new profile: a JSON Resume, or the profile as profile get returns it. Applied first. */
  replace?: Record<string, unknown>;
  /** Fields merged into `basics`. */
  basics?: Record<string, unknown>;
  add?: ProfileAdd[];
  change?: { id: string; fields: Record<string, unknown> }[];
  remove?: string[];
  /** The profile's section order, first to last. Applied last. */
  sectionOrder?: ResumeSectionKey[];
};

type Entry = { id: string; highlights?: { id: string; text: string }[] } & Record<string, unknown>;

const sections = (resume: ResumeSchema) =>
  resume as unknown as Record<EntrySection, Entry[] | undefined>;

/** The entry holding id `id` (the entry itself, or the entry a bullet belongs to). */
const locate = (resume: ResumeSchema, id: string) => {
  for (const section of ENTRY_SECTIONS) {
    const entries = sections(resume)[section] ?? [];
    for (const [index, entry] of entries.entries()) {
      if (entry.id === id) return { section, entries, index, entry, bullet: null };
      const bullet = entry.highlights?.findIndex((highlight) => highlight.id === id) ?? -1;
      if (bullet >= 0) return { section, entries, index, entry, bullet };
    }
  }
  return null;
};

const unknownId = (id: string) =>
  new Problem(
    "not-found",
    `No profile entry or bullet has id "${id}".`,
    "Run `tailory profile get` for the ids."
  );

const check = (schema: z.ZodType, fields: unknown, what: string) => {
  const { error } = schema.safeParse(fields, { error: inPlainWords });
  if (error) throw refused(`${what} doesn't fit:\n${z.prettifyError(error)}`);
};

/** Refuses two items with one id: which of them is the profile's own can't be told. */
const refuseRepeatedIds = (items: { id?: string }[]) => {
  const seen = new Set<string>();
  for (const { id } of items) {
    if (id && seen.has(id)) {
      throw refused(`Two items have the id "${id}".`, "Leave the id out of the new one.");
    }
    if (id) seen.add(id);
  }
};

const readReplacement = (document: unknown) => {
  try {
    checkResume(document);
    const { resume, ignoredFields } = importJsonResumeDocument(document);
    refuseRepeatedIds([
      ...(resume.basics.profiles ?? []),
      ...ENTRY_SECTIONS.flatMap((section) => sections(resume)[section] ?? []).flatMap((entry) => [
        entry,
        ...(entry.highlights ?? []),
      ]),
    ]);
    return { resume, ignoredFields };
  } catch (error) {
    if (error instanceof Problem) throw error;
    throw refused(
      error instanceof z.ZodError
        ? `The resume in replace doesn't fit:\n${z.prettifyError(error)}`
        : (error as Error).message
    );
  }
};

/** Puts `entry` before the first one its dates sort it before, and moves none of the others. */
const placeByDate = (spec: SectionSpec, entries: Entry[], entry: Entry) => {
  const others = entries.filter((other) => other !== entry);
  const at = others.findIndex((other) => sortEntries(spec, [other, entry])[0] === entry);
  return at < 0 ? [...others, entry] : others.toSpliced(at, 0, entry);
};

export type EditedProfile = {
  resume: ResumeSchema;
  /** Ids of the entries and bullets it added, in order. */
  added: string[];
  /** Fields of `replace` that Tailory doesn't keep. */
  ignoredFields: string[];
};

/**
 * Applies `edit` to `current` and returns the new profile, normalized so every entry and bullet
 * has an id. Throws a Problem, changing nothing, when an edit names an id or a field the
 * profile doesn't have.
 */
export const editProfile = (current: ResumeSchema, edit: ProfileEdit): EditedProfile => {
  let { resume, ignoredFields } = edit.replace
    ? readReplacement(edit.replace)
    : { resume: structuredClone(current), ignoredFields: [] };
  if (edit.basics) {
    const { profiles, location, ...fields } = edit.basics;
    if (profiles) refuseRepeatedIds(profiles as { id?: string }[]);
    resume.basics = {
      ...resume.basics,
      ...fields,
      ...(location ? { location: { ...resume.basics.location, ...location } } : {}),
      ...(profiles ? { profiles } : {}),
    } as ResumeSchema["basics"];
  }

  // The entries, bullets and links sent without ids keep the ones they have.
  resume = replaceResume(current, resume);
  // Normalize after each step that adds things, so new entries have ids the next step can use.
  const added: string[] = [];
  for (const item of edit.add ?? []) {
    if ("section" in item) {
      const before = new Set(sections(resume)[item.section]?.map((entry) => entry.id));
      check(newEntryInput(item.section), item.entry, `The new ${item.section} entry`);
      sections(resume)[item.section] = [
        ...(sections(resume)[item.section] ?? []),
        item.entry as Entry,
      ];
      resume = normalizeResume(resume);
      const entries = sections(resume)[item.section] ?? [];
      const fresh = entries.find((entry) => !before.has(entry.id));
      if (!fresh) {
        throw refused(`The new ${item.section} entry is empty; give it some text.`);
      }
      const spec = sectionSpec(item.section);
      if (spec) sections(resume)[item.section] = placeByDate(spec, entries, fresh);
      added.push(fresh.id);
      continue;
    }
    const found = locate(resume, item.entryId);
    if (!found || found.bullet !== null) throw unknownId(item.entryId);
    if (!hasBullets(found.section)) {
      throw refused(`${found.section} entries have no bullets.`);
    }
    const before = new Set(found.entry.highlights?.map((highlight) => highlight.id));
    found.entry.highlights = [...(found.entry.highlights ?? []), { id: "", text: item.bullet }];
    resume = normalizeResume(resume);
    const fresh = locate(resume, item.entryId)?.entry.highlights?.find((h) => !before.has(h.id));
    if (!fresh) throw refused("A bullet needs some text.");
    added.push(fresh.id);
  }

  for (const { id, fields } of edit.change ?? []) {
    if (id === "basics") throw refused('Change the basics with "basics", not by id.');
    const found = locate(resume, id);
    if (!found) throw unknownId(id);
    const bullet = found.bullet === null ? null : found.entry.highlights?.[found.bullet];
    if (bullet) {
      check(bulletChangeInput, fields, `The change to bullet "${id}"`);
      bullet.text = fields.text as string;
    } else {
      check(
        entryChangeInput(found.section),
        fields,
        `The change to ${found.section} entry "${id}"`
      );
      found.entries[found.index] = { ...found.entry, ...fields };
    }
  }

  const remove = new Set(edit.remove ?? []);
  for (const id of remove) {
    if (!locate(resume, id)) throw unknownId(id);
  }
  for (const section of ENTRY_SECTIONS) {
    const entries = sections(resume)[section];
    if (!entries) continue;
    sections(resume)[section] = entries
      .filter((entry) => !remove.has(entry.id))
      .map((entry) =>
        entry.highlights
          ? { ...entry, highlights: entry.highlights.filter((h) => !remove.has(h.id)) }
          : entry
      );
  }

  if (edit.sectionOrder) {
    resume.sectionOrder = normalizeSectionOrder(edit.sectionOrder, resume.sectionOrder);
  }

  return { resume: normalizeResume(resume), added, ignoredFields };
};

/** The entries and bullets of a profile, by id, in order. */
const itemsOf = (resume: ResumeSchema) =>
  new Map<string, unknown>(
    ENTRY_SECTIONS.flatMap((section) =>
      (sections(resume)[section] ?? []).flatMap(({ highlights = [], ...entry }) => [
        [entry.id, entry] as const,
        ...highlights.map((bullet) => [bullet.id, bullet] as const),
      ])
    )
  );

/** What is different in `after`, without repeating it. Empty when nothing is. */
export const compareProfiles = (before: ResumeSchema, after: ResumeSchema) => {
  const [old, now] = [itemsOf(before), itemsOf(after)];
  const kept = [...now.keys()].filter((id) => old.has(id));
  const added = now.size - kept.length;
  const removed = old.size - kept.length;
  const edited = kept.filter((id) => !sameJson(old.get(id), now.get(id))).length;
  const order = [...old.keys()].filter((id) => now.has(id));
  const basics = (
    Object.keys({ ...before.basics, ...after.basics }) as (keyof ResumeBasics)[]
  ).filter((field) => !sameJson(before.basics[field], after.basics[field]));
  return {
    ...(added && { added }),
    ...(edited && { edited }),
    ...(removed && { removed }),
    ...(!sameJson(order, kept) && { reordered: true }),
    ...(basics.length && { basics }),
    ...(!sameJson(before.sectionOrder, after.sectionOrder) && { sectionOrder: after.sectionOrder }),
  };
};

/** How many entries and bullets a profile holds, for a short summary. */
export const countItems = (resume: ResumeSchema) => {
  let entries = 0;
  let bullets = 0;
  for (const item of indexProfileItems(resume).values()) {
    if (item.kind === "highlight") bullets += 1;
    else if ((ENTRY_SECTIONS as readonly string[]).includes(item.kind)) entries += 1;
  }
  return { entries, bullets };
};
