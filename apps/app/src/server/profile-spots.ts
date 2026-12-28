// Where each change an agent made to the profile shows on its printed page, and which of them are
// decided together.

import {
  contactItems,
  contactProfileKey,
  type EntrySection,
  formatDateRange,
  profileSectionOrder,
  type ResumeSchema,
  type ResumeSectionKey,
} from "@tailory/core";

import { ORDER } from "../lib/edits";
import {
  type AnyEntry,
  entriesOf,
  entryTitle,
  isEntrySection,
  movedSection,
  SECTION_LABELS,
  str,
} from "./resume-words";
import { hadSection, type ReviewItem } from "./review";

/**
 * Where a change shows: in a part of the resume, on the first of `texts` that prints there, or all
 * of the part when there are none to look for. For something that is gone, the margin just after or
 * before the part that is next to where it was.
 */
export type PartSpot = {
  part: { section: string; item?: string; line?: string };
  edge: "on" | "after" | "before";
  texts?: string[];
};

export type PlacedInProfile = ReviewItem & {
  /** Null for what never prints, such as a photo. */
  spot: PartSpot | null;
  /** What is decided together: the fields of one entry have the same, and each bullet its own. */
  step: string;
};

type Where = Pick<PlacedInProfile, "spot" | "step">;

/** Kept, and never printed. */
const UNPRINTED = new Set(["image", "address", "postalCode", "level"]);

const prints = (resume: ResumeSchema, key: ResumeSectionKey) =>
  key === "summary" ? Boolean(str(resume.basics.summary)) : Boolean(resume[key]?.length);

/** Where a section that is gone was: after the nearest one before it that prints. */
const sectionGap = (resume: ResumeSchema, section: ResumeSectionKey): PartSpot => {
  const order = profileSectionOrder(resume);
  const before = order.slice(0, order.indexOf(section)).findLast((key) => prints(resume, key));
  return { part: { section: before ?? "basics" }, edge: "after" };
};

/** What stands next to where `id` was in `was`, of what is left in `now`. */
const gapIn = (was: readonly { id: string }[], now: readonly { id: string }[], id: string) => {
  const left = (item: { id: string }) => now.some((other) => other.id === item.id);
  const at = was.findIndex((item) => item.id === id);
  const before = was.slice(0, Math.max(at, 0)).findLast(left);
  if (before) return { id: before.id, edge: "after" } as const;
  const after = was.slice(at + 1).find(left);
  return after && ({ id: after.id, edge: "before" } as const);
};

const inBasics = ({ path, after }: ReviewItem, resume: ResumeSchema): Where => {
  const [, field = "", id = ""] = path;
  if (field === "summary") {
    const spot: PartSpot = after
      ? { part: { section: "summary" }, edge: "on", texts: [after] }
      : sectionGap(resume, "summary");
    return { spot, step: "summary" };
  }
  const on = (text: string | undefined): Where => ({
    step: "basics",
    spot: UNPRINTED.has(id || field)
      ? null
      : after && text
        ? { part: { section: "basics" }, edge: "on", texts: [text] }
        : { part: { section: "basics" }, edge: "after" },
  });
  if (field === "name" || field === "label") return on(after ?? "");
  const contacts = contactItems(resume.basics);
  // An order has no text of its own: it shows on the first of the links.
  if (id === ORDER) {
    const [first] = resume.basics.profiles ?? [];
    const text = contacts.find(({ key }) => key === contactProfileKey(first?.id ?? ""))?.text;
    return {
      step: "basics",
      spot: { part: { section: "basics" }, edge: "on", texts: [text ?? ""] },
    };
  }
  const key = field === "profiles" ? contactProfileKey(id) : `contact:${field}`;
  return on(contacts.find((contact) => contact.key === key)?.text);
};

/** What each section calls an entry on the page. */
const TITLES: Partial<Record<EntrySection, string>> = {
  volunteer: "organization",
  education: "institution",
  awards: "title",
  languages: "language",
};

const inEntries = (
  item: ReviewItem,
  section: EntrySection,
  resume: ResumeSchema,
  accepted: ResumeSchema
): Where => {
  const [, id = "", field = "", lineId = ""] = item.path;
  const entries = entriesOf(resume, section);
  const was = entriesOf(accepted, section);
  const heading: PartSpot = { part: { section }, edge: "on", texts: [SECTION_LABELS[section]] };
  // A section, or an entry, that is new as a whole is looked at as a whole.
  const isNew = entries.length > 0 && !hadSection(accepted, section);
  if (id === ORDER) return { spot: heading, step: isNew ? section : item.key };

  const entry = entries.find((other) => other.id === id);
  if (!entry) {
    const gap = gapIn(was, entries, id);
    if (!gap) return { spot: sectionGap(resume, section), step: section };
    const spot: PartSpot = { part: { section, item: gap.id }, edge: gap.edge };
    return { spot, step: `${gap.edge} ${section}/${gap.id}` };
  }
  const own = `${section}/${id}`;
  const before = was.find((other) => other.id === id);
  const added = !before || !entryTitle(section, before);
  const step = isNew ? section : own;
  const part = { section, item: id };
  if (!field) return { spot: { part, edge: "on" }, step };

  const title = str(entry[TITLES[section] ?? "name"]);
  if (field !== "highlights") return { spot: onField(item, entry, field, title), step };

  if (lineId === ORDER) return { spot: { part, edge: "on", texts: [title] }, step };
  const lines = entry.highlights ?? [];
  const line = lines.find((other) => other.id === lineId);
  if (line) {
    return {
      spot: { part: { ...part, line: lineId }, edge: "on", texts: [line.text] },
      step: isNew || added ? step : `${own}/${lineId}`,
    };
  }
  const gap = gapIn(before?.highlights ?? [], lines, lineId);
  return {
    spot: gap ? { part: { ...part, line: gap.id }, edge: gap.edge } : { part, edge: "after" },
    step: isNew || added ? step : `${gap?.edge ?? "in"} ${own}/${gap?.id ?? ""}`,
  };

  function onField({ after }: ReviewItem, of: AnyEntry, name: string, title: string) {
    if (UNPRINTED.has(name)) return null;
    if (!after) return { part, edge: "before" } satisfies PartSpot;
    const value = of[name];
    const text = Array.isArray(value)
      ? value.join(", ")
      : /date$/i.test(name)
        ? (formatDateRange(str(value)) ?? "")
        : str(value);
    // A link that isn't printed is what the title leads to.
    return { part, edge: "on", texts: name === "url" ? [text, title] : [text] } satisfies PartSpot;
  }
};

/** Each of `items` with where it shows in `resume`, given what the person last accepted. */
export const placeInProfile = (
  items: readonly ReviewItem[],
  resume: ResumeSchema,
  accepted: ResumeSchema
): PlacedInProfile[] =>
  items.map((item) => {
    const [section = ""] = item.path;
    if (section === "sectionOrder") {
      const moved = movedSection(item);
      const texts = moved && [SECTION_LABELS[moved]];
      const spot: PartSpot | null = moved ? { part: { section: moved }, edge: "on", texts } : null;
      return { ...item, spot, step: item.key };
    }
    const where = isEntrySection(section)
      ? inEntries(item, section, resume, accepted)
      : inBasics(item, resume);
    return { ...item, ...where };
  });
