import {
  ENTRY_SECTIONS,
  type EntrySection,
  normalizeUrl,
  RESUME_SECTION_KEYS,
  type ResumeBasics,
  type ResumeLocation,
  type ResumeProfile,
  type ResumeSchema,
} from "@tailory/core";
import { z } from "zod";

// What an agent may put in each part of the profile. The field lists are typed against core's
// model, so a field added there has to be added here too.

/** An object that refuses a field it doesn't have, naming the ones it does. */
export const strict = <T extends z.ZodRawShape>(shape: T, hint = "") =>
  z.strictObject(shape, {
    error: (issue) => {
      if (issue.code !== "unrecognized_keys") return undefined;
      const unknown = issue.keys.map((key) => `"${key}"`).join(", ");
      const known = Object.keys(shape).join(", ");
      return `Unknown field ${unknown}. ${known ? `The fields are: ${known}.` : "It takes none."}${hint}`;
    },
  });

/** Either of two shapes. Reports what is wrong with the one the input comes closest to. */
export const either = <A extends z.ZodType, B extends z.ZodType>(a: A, b: B) =>
  z.union([a, b], {
    error: (issue) => {
      if (issue.code !== "invalid_union") return undefined;
      const [closest] = [...issue.errors].sort((x, y) => x.length - y.length);
      return closest
        ?.map(({ path, message }) => (path.length ? `${path.join(".")}: ${message}` : message))
        .join("; ");
    },
  });

const text = z.string();
const list = z.array(text);
const url = text.refine((value) => !value.trim() || normalizeUrl(value) !== undefined, {
  error: "Must be a web address such as https://example.com",
});

type Fields<T> = Record<keyof T, z.ZodType>;

const BASICS = {
  name: text,
  label: text,
  image: url,
  email: text,
  phone: text,
  url,
  summary: text,
} satisfies Fields<Omit<ResumeBasics, "location" | "profiles">>;

const LOCATION = {
  address: text,
  postalCode: text,
  city: text,
  countryCode: text,
  region: text,
} satisfies Fields<ResumeLocation>;

const LINK = { network: text, username: text, url } satisfies Fields<Omit<ResumeProfile, "id">>;

const ENTRY: Record<EntrySection, Record<string, z.ZodType>> = {
  work: {
    name: text,
    position: text,
    url,
    startDate: text,
    endDate: text,
    summary: text,
    highlights: list,
  },
  volunteer: {
    organization: text,
    position: text,
    url,
    startDate: text,
    endDate: text,
    summary: text,
    highlights: list,
  },
  education: {
    institution: text,
    url,
    area: text,
    studyType: text,
    startDate: text,
    endDate: text,
    score: text,
    courses: list,
  },
  awards: { title: text, date: text, awarder: text, summary: text },
  certificates: { name: text, date: text, issuer: text, url },
  publications: { name: text, publisher: text, releaseDate: text, url, summary: text },
  skills: { name: text, level: text, keywords: list },
  languages: { language: text, fluency: text },
  interests: { name: text, keywords: list },
  references: { name: text, reference: text },
  projects: {
    name: text,
    description: text,
    highlights: list,
    keywords: list,
    startDate: text,
    endDate: text,
    url,
    roles: list,
    entity: text,
    type: text,
  },
} satisfies {
  [S in EntrySection]: Fields<Omit<NonNullable<ResumeSchema[S]>[number], "id">>;
};

const mapFields = (fields: Record<string, z.ZodType>, wrap: (type: z.ZodType) => z.ZodType) =>
  Object.fromEntries(Object.entries(fields).map(([name, type]) => [name, wrap(type)]));
const optional = (fields: Record<string, z.ZodType>) => mapFields(fields, z.optional);
/** Other apps write null for a field without a value. */
const nullish = (fields: Record<string, z.ZodType>) => mapFields(fields, z.nullish);

/** Fields to merge into the basics. */
export const basicsInput = strict({
  ...optional(BASICS),
  location: strict(optional(LOCATION)).optional(),
  profiles: z.array(strict({ id: text.optional(), ...optional(LINK) })).optional(),
});

/** Whether a section's entries have bullets. */
export const hasBullets = (section: EntrySection) => "highlights" in ENTRY[section];

/** The fields of a new entry. */
export const newEntryInput = (section: EntrySection) => strict(optional(ENTRY[section]));

/** Fields to merge into an entry. Its bullets change by their own ids. */
export const entryChangeInput = (section: EntrySection) => {
  const { highlights, ...fields } = ENTRY[section];
  return strict(
    optional(fields),
    highlights && " Change bullets by their own ids, and add them with add."
  );
};

/** A bullet's new text. */
export const bulletChangeInput = strict({
  text: text.refine((value) => value.trim(), {
    error: "A bullet needs some text. Take it out with remove.",
  }),
});

const id = z.unknown().optional();
const bullet = z.union([text, strict({ id, text })], {
  error: 'Must be text, or { "id", "text" } as get-profile returns it',
});

const resumeInput = strict({
  basics: strict({
    ...nullish(BASICS),
    location: strict(nullish(LOCATION)).nullish(),
    profiles: z.array(strict({ id, ...nullish(LINK) })).nullish(),
  }).optional(),
  ...Object.fromEntries(
    ENTRY_SECTIONS.map((section) => [
      section,
      z
        .array(
          strict({
            id,
            ...nullish(ENTRY[section]),
            ...(hasBullets(section) && { highlights: z.array(bullet).nullish() }),
          })
        )
        .optional(),
    ])
  ),
  sectionOrder: z.array(z.enum(RESUME_SECTION_KEYS)).optional(),
});

/**
 * Checks a whole JSON Resume. Fields Tailory doesn't keep are no error in a file from another app:
 * they come back as `ignoredFields`, such as "meta" and "work.team". Throws a ZodError for a field
 * of the wrong type.
 */
export const checkResume = (document: unknown): { ignoredFields: string[] } => {
  const ignored = new Set<string>();
  const wrong: z.core.$ZodIssue[] = [];
  for (const issue of resumeInput.safeParse(document).error?.issues ?? []) {
    if (issue.code !== "unrecognized_keys") {
      wrong.push(issue);
      continue;
    }
    const path = issue.path.filter((part) => typeof part === "string");
    for (const key of issue.keys) ignored.add([...path, key].join("."));
  }
  if (wrong.length) throw new z.ZodError(wrong);
  return { ignoredFields: [...ignored] };
};
