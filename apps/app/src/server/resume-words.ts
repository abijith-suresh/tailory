// How sections, entries and items of the profile are named, on every page and in the change log.

import {
  contactItems,
  ENTRY_SECTIONS,
  type EntrySection,
  listLines,
  type ResumeSchema,
  type ResumeSectionKey,
  SUMMARY_KEY,
} from "@tailory/core";

export const SECTION_LABELS: Record<ResumeSectionKey, string> = {
  summary: "Summary",
  work: "Experience",
  volunteer: "Volunteer",
  education: "Education",
  awards: "Awards",
  publications: "Publications",
  skills: "Skills",
  languages: "Languages",
  interests: "Interests",
  projects: "Projects",
  references: "References",
  certificates: "Certifications",
};

/** The first section to stand elsewhere in a change to their order, which says them in order. */
export const movedSection = (order: { before: string | null; after: string | null }) => {
  const [was, now] = [order.before, order.after].map((text) => text?.split(", ") ?? []);
  const label = now?.find((name, at) => name !== was?.[at]);
  return (Object.keys(SECTION_LABELS) as ResumeSectionKey[]).find(
    (key) => SECTION_LABELS[key] === label
  );
};

/** The profile's sections as part of a sentence. */
export const SECTION_NAMES: Record<EntrySection | "basics", string> = {
  basics: "the basics",
  work: "experience",
  education: "education",
  projects: "projects",
  skills: "skills",
  volunteer: "volunteering",
  certificates: "certifications",
  awards: "awards",
  publications: "publications",
  languages: "languages",
  interests: "interests",
  references: "references",
};

export type AnyEntry = Record<string, unknown> & {
  id: string;
  highlights?: { id: string; text: string }[];
};

export const isEntrySection = (key: string): key is EntrySection =>
  (ENTRY_SECTIONS as readonly string[]).includes(key);

export const entriesOf = (profile: ResumeSchema, section: EntrySection) =>
  (profile[section] ?? []) as unknown as AnyEntry[];

export const str = (value: unknown) => (typeof value === "string" ? value.trim() : "");

export const joined = (separator: string, ...parts: unknown[]) =>
  parts.map(str).filter(Boolean).join(separator);

export const entryTitle = (section: EntrySection, entry: AnyEntry) => {
  switch (section) {
    case "work":
      return joined(", ", entry.position, entry.name);
    case "volunteer":
      return joined(", ", entry.position, entry.organization);
    case "education":
      return joined(", ", joined(" in ", entry.studyType, entry.area), entry.institution);
    case "awards":
      return str(entry.title);
    case "languages":
      return joined(", ", entry.language, entry.fluency);
    case "skills":
    case "interests":
      return joined(": ", entry.name, (entry.keywords as string[] | undefined)?.join(", "));
    default:
      return str(entry.name);
  }
};

/** What a profile item says: an entry's title, or the text of a line. Null when it is gone. */
export const itemText = (profile: ResumeSchema, id: string): string | null => {
  if (id === SUMMARY_KEY) return str(profile.basics.summary);
  const contact = contactItems(profile.basics).find(({ key }) => key === id);
  if (contact) return contact.text;
  for (const section of ENTRY_SECTIONS) {
    for (const entry of entriesOf(profile, section)) {
      if (entry.id === id) return entryTitle(section, entry) || "Untitled";
      const bullet = entry.highlights?.find((highlight) => highlight.id === id);
      if (bullet) return bullet.text;
      const list = listLines(section, entry).find((line) => line.id === id);
      if (list) {
        // A group of skills or an interest says which by its name; a list under an entry, by its own.
        const group = section === "skills" || section === "interests" ? str(entry.name) : "";
        return `${group || list.label}: ${list.text}`;
      }
    }
  }
  return null;
};
