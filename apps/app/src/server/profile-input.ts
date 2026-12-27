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

import { PROFILE_FIELDS } from "../shared/commands";

// What an agent may put in each part of the profile, from the table of commands.

const KINDS: Record<string, string> = {
  string: "text",
  boolean: "true or false",
  array: "a list",
  record: "an object",
  object: "an object",
};

/** Says what a value must be. For a parse, where the field has no message of its own. */
export const inPlainWords: z.core.$ZodErrorMap = (issue) => {
  if (issue.code === "invalid_value") return `must be one of ${issue.values.join(", ")}`;
  if (issue.code !== "invalid_type") return undefined;
  return issue.input === undefined ? "is needed" : `must be ${KINDS[issue.expected]}`;
};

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

/** The fields in core's model, by the part of the profile they belong to. */
type CoreFields = {
  basics: Exclude<keyof ResumeBasics, "location" | "profiles">;
  location: keyof ResumeLocation;
  link: Exclude<keyof ResumeProfile, "id">;
} & { [S in EntrySection]: Exclude<keyof NonNullable<ResumeSchema[S]>[number], "id"> };
type TableFields = {
  [Part in keyof typeof PROFILE_FIELDS]: keyof (typeof PROFILE_FIELDS)[Part];
};
type Within<A extends B, B> = keyof A;
/** Fails to compile when core's model has a field the table lacks, or the other way around. */
type Part = Within<CoreFields, TableFields> & Within<TableFields, CoreFields>;

const TYPES = { text, url, list, bullets: list };
const typesOf = (part: Part): Record<string, z.ZodType> =>
  Object.fromEntries(
    Object.entries(PROFILE_FIELDS[part]).map(([name, type]) => [name, TYPES[type]])
  );

const mapFields = (fields: Record<string, z.ZodType>, wrap: (type: z.ZodType) => z.ZodType) =>
  Object.fromEntries(Object.entries(fields).map(([name, type]) => [name, wrap(type)]));
const optional = (fields: Record<string, z.ZodType>) => mapFields(fields, z.optional);
/** Other apps write null for a field without a value. */
const nullish = (fields: Record<string, z.ZodType>) => mapFields(fields, z.nullish);

/** Fields to merge into the basics. */
export const basicsInput = strict({
  ...optional(typesOf("basics")),
  location: strict(optional(typesOf("location"))).optional(),
  profiles: z.array(strict({ id: text.optional(), ...optional(typesOf("link")) })).optional(),
});

export const hasBullets = (section: EntrySection) => "highlights" in PROFILE_FIELDS[section];

export const newEntryInput = (section: EntrySection) => strict(optional(typesOf(section)));

/** Fields to merge into an entry. Its bullets change by their own ids. */
export const entryChangeInput = (section: EntrySection) => {
  const { highlights, ...fields } = typesOf(section);
  return strict(
    optional(fields),
    highlights && " Change bullets by their own ids, and add them with add."
  );
};

export const bulletChangeInput = strict({
  text: text.refine((value) => value.trim(), {
    error: "A bullet needs some text. Take it out with remove.",
  }),
});

const id = z.unknown().optional();
const bullet = z.union([text, strict({ id, text })], {
  error: 'Must be text, or { "id", "text" } as profile get returns it',
});

const resumeInput = z.object({
  basics: z
    .object({
      ...nullish(typesOf("basics")),
      location: z.object(nullish(typesOf("location"))).nullish(),
      profiles: z.array(z.object({ id, ...nullish(typesOf("link")) })).nullish(),
    })
    .optional(),
  ...Object.fromEntries(
    ENTRY_SECTIONS.map((section) => [
      section,
      z
        .array(
          z.object({
            id,
            ...nullish(typesOf(section)),
            ...(hasBullets(section) && { highlights: z.array(bullet).nullish() }),
          })
        )
        .optional(),
    ])
  ),
  sectionOrder: z.array(z.enum(RESUME_SECTION_KEYS)).optional(),
});

/**
 * Throws a ZodError for a field of the wrong type in a whole JSON Resume. A field Tailory doesn't
 * keep is no error in a file from another app: the import lists it.
 */
export const checkResume = (document: unknown) => {
  resumeInput.parse(document, { error: inPlainWords });
};
