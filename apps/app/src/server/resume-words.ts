// How sections, entries and items of the profile are named, on every page and in the change log.

import {
  CONTACT_KEYS,
  contactProfileKey,
  ENTRY_SECTIONS,
  type EntrySection,
  type ResumeSchema,
  type ResumeSectionKey,
  SUMMARY_KEY,
} from "@tailory/core";

export const SECTION_LABELS: Record<ResumeSectionKey, string> = {
  summary: "Summary",
  work: "Experience",
  volunteer: "Volunteering",
  education: "Education",
  awards: "Awards",
  publications: "Publications",
  skills: "Skills",
  languages: "Languages",
  interests: "Interests",
  projects: "Projects",
  references: "References",
  certificates: "Certificates",
};

/** The profile's sections as part of a sentence. */
export const SECTION_NAMES: Record<EntrySection | "basics", string> = {
  basics: "the basics",
  work: "work",
  education: "education",
  projects: "projects",
  skills: "skills",
  volunteer: "volunteering",
  certificates: "certificates",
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

/** The contact details an application can leave out, by key, with what each says. */
export const contactsOf = ({ basics }: ResumeSchema) => [
  { key: CONTACT_KEYS.email as string, text: str(basics.email) },
  { key: CONTACT_KEYS.phone as string, text: str(basics.phone) },
  {
    key: CONTACT_KEYS.location as string,
    text: joined(", ", basics.location?.city, basics.location?.region),
  },
  { key: CONTACT_KEYS.url as string, text: str(basics.url) },
  ...(basics.profiles ?? []).map((link) => ({
    key: contactProfileKey(link.id),
    text: str(link.url) || str(link.username),
  })),
];

/** What a profile item says: an entry's title, or the text of a line. Null when it is gone. */
export const itemText = (profile: ResumeSchema, id: string): string | null => {
  if (id === SUMMARY_KEY) return str(profile.basics.summary);
  const contact = contactsOf(profile).find(({ key }) => key === id);
  if (contact) return contact.text;
  for (const section of ENTRY_SECTIONS) {
    for (const entry of entriesOf(profile, section)) {
      if (entry.id === id) return entryTitle(section, entry) || "Untitled";
      const bullet = entry.highlights?.find((highlight) => highlight.id === id);
      if (bullet) return bullet.text;
    }
  }
  return null;
};
