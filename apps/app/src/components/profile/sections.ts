import {
  formatDateRange,
  monthRank,
  type ResumeSchema,
  type ResumeSectionKey,
} from "@tailory/core";

import { linkProblem } from "../../lib/link-site";
import type { ProfileSection } from "../../server/profile-page";

// The profile's sections described as data: their fields, how a row names an entry, and how
// entries sort. The profile editor renders these; adding a section is one entry here.

/**
 * `list` holds short strings typed as one comma-separated line. `link` names the site from the
 * address. `month` is a month picker; `end` is one with a "Current" switch beside its label.
 * `language` and `fluency` take any text and suggest some.
 */
export type FieldKind =
  | "text"
  | "textarea"
  | "list"
  | "link"
  | "month"
  | "end"
  | "language"
  | "fluency";

export type FieldSpec = {
  key: string;
  label: string;
  kind?: FieldKind;
  /** Takes the full width of the form. Text areas, lists and links always do. */
  wide?: boolean;
  /** Edited less often: it sits under "More", after the bullets. */
  more?: boolean;
};

export type SectionSpec = {
  key: ProfileSection;
  title: string;
  /** One entry and many, in "4 roles" and "Add role". */
  one: string;
  many: string;
  fields: FieldSpec[];
  /** Entries have lines (bullets). */
  lines?: boolean;
  /** The field that has to be filled in; it names the entry. */
  required: string;
  /** The start date, the end date when there is one, and whether the start date is required. */
  dates?: { start: string; end?: string; required?: boolean };
  /** The label on the switch that means the entry hasn't ended. */
  current?: string;
  /** The row's title and the line under it. */
  rowTitle: (entry: Entry) => string;
  rowSub: (entry: Entry) => string;
};

/** A section entry, read generically: every entry has an id, some have lines. */
export type Entry = {
  id: string;
  highlights?: { id: string; text: string }[];
  [field: string]: unknown;
};

export const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
const join = (parts: unknown[], separator: string) =>
  parts.map(text).filter(Boolean).join(separator);
const listText = (value: unknown) => (Array.isArray(value) ? value.join(", ") : "");

const START = { key: "startDate", label: "Start", kind: "month" } as const;
const END = { key: "endDate", label: "End", kind: "end" } as const;
const RANGE = { start: "startDate", end: "endDate" };
const REQUIRED_RANGE = { ...RANGE, required: true };
const LINK = { key: "url", label: "Link", kind: "link" } as const;
const MORE = { more: true } as const;

export const SECTIONS: SectionSpec[] = [
  {
    key: "work",
    title: "Experience",
    one: "role",
    many: "roles",
    fields: [
      { key: "position", label: "Role" },
      { key: "name", label: "Company" },
      START,
      END,
      { key: "location", label: "Location" },
      { ...LINK, ...MORE },
      { key: "description", label: "About the company", kind: "textarea", more: true },
      { key: "summary", label: "Summary", kind: "textarea", more: true },
    ],
    lines: true,
    required: "position",
    dates: REQUIRED_RANGE,
    current: "Current",
    rowTitle: (e) => text(e.position) || text(e.name),
    rowSub: (e) => (text(e.position) ? text(e.name) : ""),
  },
  {
    key: "projects",
    title: "Projects",
    one: "project",
    many: "projects",
    fields: [
      { key: "name", label: "Name" },
      { key: "entity", label: "Where" },
      START,
      END,
      { key: "type", label: "Type", more: true },
      { key: "roles", label: "Roles", kind: "list", more: true },
      { key: "keywords", label: "Keywords", kind: "list", more: true },
      { ...LINK, ...MORE },
      { key: "description", label: "Description", kind: "textarea", more: true },
    ],
    lines: true,
    required: "name",
    dates: RANGE,
    current: "Ongoing",
    rowTitle: (e) => text(e.name),
    rowSub: (e) => join([listText(e.roles), e.entity, e.type], " · "),
  },
  {
    key: "education",
    title: "Education",
    one: "school",
    many: "schools",
    fields: [
      { key: "institution", label: "School", wide: true },
      { key: "studyType", label: "Degree" },
      { key: "area", label: "Study" },
      START,
      { ...END, label: "End" },
      { key: "score", label: "Grade" },
      { key: "courses", label: "Courses", kind: "list" },
      LINK,
    ],
    required: "institution",
    dates: REQUIRED_RANGE,
    current: "Studying",
    rowTitle: (e) => join([e.studyType, e.area], ", ") || text(e.institution),
    rowSub: (e) => (join([e.studyType, e.area], "") ? text(e.institution) : ""),
  },
  {
    key: "volunteer",
    title: "Volunteering",
    one: "role",
    many: "roles",
    fields: [
      { key: "position", label: "Role" },
      { key: "organization", label: "Organisation" },
      START,
      END,
      { ...LINK, ...MORE },
      { key: "summary", label: "Summary", kind: "textarea", more: true },
    ],
    lines: true,
    required: "position",
    dates: REQUIRED_RANGE,
    current: "Current",
    rowTitle: (e) => text(e.position) || text(e.organization),
    rowSub: (e) => (text(e.position) ? text(e.organization) : ""),
  },
  {
    key: "awards",
    title: "Awards",
    one: "award",
    many: "awards",
    fields: [
      { key: "title", label: "Award", wide: true },
      { key: "awarder", label: "From" },
      { key: "date", label: "Date", kind: "month" },
      { key: "summary", label: "Summary", kind: "textarea" },
    ],
    required: "title",
    dates: { start: "date" },
    rowTitle: (e) => text(e.title),
    rowSub: (e) => text(e.awarder),
  },
  {
    key: "certificates",
    title: "Certifications",
    one: "certificate",
    many: "certificates",
    fields: [
      { key: "name", label: "Certificate", wide: true },
      { key: "issuer", label: "Issuer" },
      { key: "date", label: "Date", kind: "month" },
      LINK,
    ],
    required: "name",
    dates: { start: "date" },
    rowTitle: (e) => text(e.name),
    rowSub: (e) => text(e.issuer),
  },
  {
    key: "skills",
    title: "Skills",
    one: "skill group",
    many: "skill groups",
    fields: [
      { key: "name", label: "Group" },
      { key: "keywords", label: "Skills", kind: "list" },
    ],
    required: "name",
    rowTitle: (e) => text(e.name),
    rowSub: (e) => listText(e.keywords),
  },
  {
    key: "languages",
    title: "Languages",
    one: "language",
    many: "languages",
    fields: [
      { key: "language", label: "Language", kind: "language" },
      { key: "fluency", label: "Level", kind: "fluency" },
    ],
    required: "language",
    rowTitle: (e) => text(e.language),
    rowSub: (e) => text(e.fluency),
  },
  {
    key: "publications",
    title: "Publications",
    one: "publication",
    many: "publications",
    fields: [
      { key: "name", label: "Title", wide: true },
      { key: "publisher", label: "Publisher" },
      { key: "releaseDate", label: "Date", kind: "month" },
      LINK,
      { key: "summary", label: "Summary", kind: "textarea" },
    ],
    required: "name",
    dates: { start: "releaseDate" },
    rowTitle: (e) => text(e.name),
    rowSub: (e) => text(e.publisher),
  },
  {
    key: "interests",
    title: "Interests",
    one: "interest",
    many: "interests",
    fields: [
      { key: "name", label: "Interest" },
      { key: "keywords", label: "Details", kind: "list" },
    ],
    required: "name",
    rowTitle: (e) => text(e.name),
    rowSub: (e) => listText(e.keywords),
  },
  {
    key: "references",
    title: "References",
    one: "reference",
    many: "references",
    fields: [
      { key: "name", label: "Name", wide: true },
      { key: "reference", label: "Reference", kind: "textarea" },
    ],
    required: "name",
    rowTitle: (e) => text(e.name),
    rowSub: (e) => text(e.reference),
  },
];

/** Sections that only show in the sidebar when the profile has entries in them. */
export const OPTIONAL_SECTIONS = new Set<ProfileSection>([
  "publications",
  "interests",
  "references",
]);

export const sectionSpec = (key: string) => SECTIONS.find((spec) => spec.key === key);

export const FLUENCY = ["Native", "Fluent", "Professional", "Conversational", "Basic"];

/** The entries of `section`, made an array when the resume has none. */
export const entriesOf = (resume: ResumeSchema, section: ProfileSection): Entry[] => {
  resume[section] ??= [];
  return resume[section] as unknown as Entry[];
};

/** An entry's dates as a row shows them, the same as they print. */
export const entryWhen = (spec: SectionSpec, entry: Entry) =>
  spec.dates
    ? formatDateRange(
        text(entry[spec.dates.start]),
        spec.dates.end ? text(entry[spec.dates.end]) : ""
      )
    : "";

/**
 * Entries newest first: by end date (ongoing first), then start date. Entries without dates keep
 * their order, after the dated ones. Undated sections keep the order they have.
 */
export function sortEntries<T extends Entry>(spec: SectionSpec, entries: readonly T[]): T[] {
  const dates = spec.dates;
  if (!dates) return [...entries];
  const rank = (entry: T) => {
    const start = monthRank(text(entry[dates.start]));
    const end = dates.end ? monthRank(text(entry[dates.end]) || text(entry[dates.start])) : start;
    return [end, start] as const;
  };
  return entries
    .map((entry, index) => ({ entry, index, rank: rank(entry) }))
    .sort((a, b) => {
      for (let i = 0; i < 2; i++) {
        const x = a.rank[i] as number;
        const y = b.rank[i] as number;
        if (x !== y) {
          if (x === Number.NEGATIVE_INFINITY) return 1;
          if (y === Number.NEGATIVE_INFINITY) return -1;
          return y - x;
        }
      }
      return a.index - b.index;
    })
    .map(({ entry }) => entry);
}

/** A blank entry for `spec`, with a new id. */
export const blankEntry = (spec: SectionSpec, id: string): Entry => {
  const entry: Entry = { id };
  for (const field of spec.fields) entry[field.key] = field.kind === "list" ? [] : "";
  if (spec.lines) entry.highlights = [];
  return entry;
};

/**
 * What is wrong with a filled-in entry, as `[field, message]` in the label's place, or null. The
 * required field must be there, a required start date must be there, an end can't come before the
 * start, and a link has to be a web address.
 */
export function entryProblem(spec: SectionSpec, entry: Entry): [string, string] | null {
  const required = spec.fields.find((field) => field.key === spec.required);
  if (!text(entry[spec.required])) return [spec.required, `${required?.label ?? "This"} is needed`];
  if (spec.dates) {
    const start = text(entry[spec.dates.start]);
    const startLabel = spec.fields.find((field) => field.key === spec.dates?.start)?.label;
    if (spec.dates.required && !start) {
      return [spec.dates.start, `${startLabel ?? "Start"} is needed`];
    }
    const end = spec.dates.end ? text(entry[spec.dates.end]) : "";
    if (start && end && spec.dates.end && monthRank(end) < monthRank(start)) {
      return [spec.dates.end, "Ends before it starts"];
    }
  }
  for (const { key, kind } of spec.fields) {
    const problem = kind === "link" && linkProblem(text(entry[key]));
    if (problem) return [key, problem];
  }
  return null;
}

/** "1 role", "4 roles". */
export const countOf = (spec: SectionSpec, count: number) =>
  `${count} ${count === 1 ? spec.one : spec.many}`;

/** Sections other than the basics, as the section order names them. */
export const isProfileSection = (key: ResumeSectionKey | string): key is ProfileSection =>
  SECTIONS.some((spec) => spec.key === key);

/** A comma-separated line as a list, blanks dropped. */
