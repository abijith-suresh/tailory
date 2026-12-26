import type {
  ResumeAward,
  ResumeCertificate,
  ResumeEducation,
  ResumeHighlight,
  ResumeInterest,
  ResumeLanguage,
  ResumeProject,
  ResumePublication,
  ResumeReference,
  ResumeSchema,
  ResumeSkill,
  ResumeVolunteer,
  ResumeWork,
} from "../types/resume.ts";
import { isPresent, PRESENT, parseMonth } from "./dates.ts";
import { normalizeResume, normalizeUrl } from "./normalize.ts";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function ensureArray(value: unknown, fieldName: string): unknown[] {
  if (value === undefined) {
    return [];
  }

  if (Array.isArray(value)) {
    return value;
  }

  throw new Error(`Invalid JSON Resume: '${fieldName}' must be an array.`);
}

function parseString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/** An address Tailory can't read, such as "doi:…", isn't taken, so it is listed as left out. */
function parseUrl(value: unknown): string | undefined {
  const text = parseString(value);
  return text?.trim() && !normalizeUrl(text) ? undefined : text;
}

const TAILORY_ID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/**
 * The id Tailory gave an item, or "" for normalizing to fill in. Another app's id, such as "1",
 * could name something else in the next file, so it isn't kept.
 */
function parseId(value: unknown): string {
  return typeof value === "string" && TAILORY_ID_RE.test(value) ? value : "";
}

/*
 * JSON Resume says a job is current by leaving its end date out. Where that isn't enough to read
 * an export back, it adds `current`: true on anything else that goes on, false on a job that
 * ended on no known date.
 */

function parseEndDate(entry: Record<string, unknown>): string | undefined {
  return entry.current === true ? PRESENT : parseString(entry.endDate);
}

/**
 * A job with a start and no end is the current one. An entry with Tailory's id, as `profile get`
 * returns it, means what it says.
 */
function parseJobEndDate(entry: Record<string, unknown>): string | undefined {
  const open = entry.endDate === undefined || entry.endDate === null || entry.endDate === "";
  return open && parseString(entry.startDate) && entry.current !== false && !parseId(entry.id)
    ? PRESENT
    : parseEndDate(entry);
}

function parseCurrent(entry: Record<string, unknown>): boolean | undefined {
  return typeof entry.current === "boolean" ? entry.current : undefined;
}

/** JSON Resume bullets are plain strings; Tailory's own have an id too. */
function parseHighlights(value: unknown): ResumeHighlight[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }

  return value.flatMap((bullet) => {
    const { id, text } = isRecord(bullet) ? bullet : { id: "", text: bullet };
    return typeof text === "string" ? [{ id: parseId(id), text }] : [];
  });
}

function parseBasics(input: unknown): Record<string, unknown> {
  if (input === undefined) {
    return {};
  }

  if (!isRecord(input)) {
    throw new Error("Invalid JSON Resume: 'basics' must be an object.");
  }

  const location = isRecord(input.location)
    ? {
        address: parseString(input.location.address),
        postalCode: parseString(input.location.postalCode),
        city: parseString(input.location.city),
        countryCode: parseString(input.location.countryCode),
        region: parseString(input.location.region),
      }
    : undefined;

  const profiles = Array.isArray(input.profiles)
    ? input.profiles.filter(isRecord).map((profile) => ({
        id: parseId(profile.id),
        network: parseString(profile.network),
        username: parseString(profile.username),
        url: parseUrl(profile.url),
      }))
    : undefined;

  return {
    name: parseString(input.name),
    label: parseString(input.label),
    image: parseUrl(input.image),
    email: parseString(input.email),
    phone: parseString(input.phone),
    url: parseUrl(input.url),
    summary: parseString(input.summary),
    location,
    profiles,
  };
}

function parseObjectArray<T>(
  value: unknown,
  fieldName: string,
  mapEntry: (entry: Record<string, unknown>) => Partial<T>
): (Partial<T> & { id: string })[] {
  return ensureArray(value, fieldName).map((entry) => {
    if (!isRecord(entry)) {
      throw new Error(`Invalid JSON Resume: each '${fieldName}' entry must be an object.`);
    }

    return { ...mapEntry(entry), id: parseId(entry.id) };
  });
}

export function parseJsonResumeString(source: string): ResumeSchema {
  return parseJsonResumeDocument(parseJsonSource(source));
}

function parseJsonSource(source: string): unknown {
  try {
    return JSON.parse(source);
  } catch {
    throw new Error("Invalid JSON file. Please upload a valid JSON Resume document.");
  }
}

/**
 * The paths of values the import doesn't keep: fields Tailory has no place for, such as `meta` or
 * `work.team`, and fields of the wrong type. `read` is what the import took from `value`.
 */
function findIgnoredFields(value: unknown, read: unknown, path = ""): string[] {
  if (Array.isArray(value) && Array.isArray(read)) {
    return [...new Set(value.flatMap((item, at) => findIgnoredFields(item, read[at], path)))];
  }
  if (!isRecord(value) || !isRecord(read)) return [];
  return Object.entries(value).flatMap(([key, child]) => {
    const at = path ? `${path}.${key}` : key;
    const kept = Object.hasOwn(read, key) ? read[key] : undefined;
    if (kept !== undefined) return findIgnoredFields(child, kept, at);
    return child === null ? [] : [at];
  });
}

export interface JsonResumeImport {
  resume: ResumeSchema;
  ignoredFields: string[];
}

export function parseJsonResumeImport(source: string): JsonResumeImport {
  return importJsonResumeDocument(parseJsonSource(source));
}

export function parseJsonResumeDocument(document: unknown): ResumeSchema {
  return importJsonResumeDocument(document).resume;
}

export function importJsonResumeDocument(document: unknown): JsonResumeImport {
  if (!isRecord(document)) {
    throw new Error("Invalid JSON Resume: top-level document must be an object.");
  }

  const read = {
    basics: parseBasics(document.basics),
    work: parseObjectArray(document.work, "work", (entry) => ({
      name: parseString(entry.name),
      position: parseString(entry.position),
      location: parseString(entry.location),
      description: parseString(entry.description),
      url: parseUrl(entry.url),
      startDate: parseString(entry.startDate),
      endDate: parseJobEndDate(entry),
      current: parseCurrent(entry),
      summary: parseString(entry.summary),
      highlights: parseHighlights(entry.highlights),
    })) as ResumeSchema["work"],
    volunteer: parseObjectArray(document.volunteer, "volunteer", (entry) => ({
      organization: parseString(entry.organization),
      position: parseString(entry.position),
      url: parseUrl(entry.url),
      startDate: parseString(entry.startDate),
      endDate: parseEndDate(entry),
      current: parseCurrent(entry),
      summary: parseString(entry.summary),
      highlights: parseHighlights(entry.highlights),
    })) as ResumeSchema["volunteer"],
    education: parseObjectArray(document.education, "education", (entry) => ({
      institution: parseString(entry.institution),
      url: parseUrl(entry.url),
      area: parseString(entry.area),
      studyType: parseString(entry.studyType),
      startDate: parseString(entry.startDate),
      endDate: parseEndDate(entry),
      current: parseCurrent(entry),
      score: parseString(entry.score),
      courses: Array.isArray(entry.courses)
        ? entry.courses.filter((value): value is string => typeof value === "string")
        : undefined,
    })) as ResumeSchema["education"],
    awards: parseObjectArray(document.awards, "awards", (entry) => ({
      title: parseString(entry.title),
      date: parseString(entry.date),
      awarder: parseString(entry.awarder),
      summary: parseString(entry.summary),
    })) as ResumeSchema["awards"],
    certificates: parseObjectArray(document.certificates, "certificates", (entry) => ({
      name: parseString(entry.name),
      date: parseString(entry.date),
      issuer: parseString(entry.issuer),
      url: parseUrl(entry.url),
    })) as ResumeSchema["certificates"],
    publications: parseObjectArray(document.publications, "publications", (entry) => ({
      name: parseString(entry.name),
      publisher: parseString(entry.publisher),
      releaseDate: parseString(entry.releaseDate),
      url: parseUrl(entry.url),
      summary: parseString(entry.summary),
    })) as ResumeSchema["publications"],
    skills: parseObjectArray(document.skills, "skills", (entry) => ({
      name: parseString(entry.name),
      level: parseString(entry.level),
      keywords: Array.isArray(entry.keywords)
        ? entry.keywords.filter((value): value is string => typeof value === "string")
        : undefined,
    })) as ResumeSchema["skills"],
    languages: parseObjectArray(document.languages, "languages", (entry) => ({
      language: parseString(entry.language),
      fluency: parseString(entry.fluency),
    })) as ResumeSchema["languages"],
    interests: parseObjectArray(document.interests, "interests", (entry) => ({
      name: parseString(entry.name),
      keywords: Array.isArray(entry.keywords)
        ? entry.keywords.filter((value): value is string => typeof value === "string")
        : undefined,
    })) as ResumeSchema["interests"],
    references: parseObjectArray(document.references, "references", (entry) => ({
      name: parseString(entry.name),
      reference: parseString(entry.reference),
    })) as ResumeSchema["references"],
    projects: parseObjectArray(document.projects, "projects", (entry) => ({
      name: parseString(entry.name),
      description: parseString(entry.description),
      highlights: parseHighlights(entry.highlights),
      keywords: Array.isArray(entry.keywords)
        ? entry.keywords.filter((value): value is string => typeof value === "string")
        : undefined,
      startDate: parseString(entry.startDate),
      endDate: parseEndDate(entry),
      current: parseCurrent(entry),
      url: parseUrl(entry.url),
      roles: Array.isArray(entry.roles)
        ? entry.roles.filter((value): value is string => typeof value === "string")
        : undefined,
      entity: parseString(entry.entity),
      type: parseString(entry.type),
    })) as ResumeSchema["projects"],
    ...(document.sectionOrder === undefined ? {} : { sectionOrder: document.sectionOrder }),
  };
  const normalized = normalizeResume(read as unknown as ResumeSchema);

  if (!normalized.basics.name && !normalized.basics.email && !normalized.basics.label) {
    throw new Error(
      "Invalid JSON Resume: add at least basic identity fields like name, email, or label."
    );
  }

  return { resume: normalized, ignoredFields: findIgnoredFields(document, read) };
}

function stripEmptyStringValues<T extends Record<string, unknown>>(value: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(value).filter(([, entry]) => entry !== undefined && entry !== "")
  ) as Partial<T>;
}

function exportBasics(basics: ResumeSchema["basics"]): Record<string, unknown> {
  const location = stripEmptyStringValues({
    address: basics.location?.address,
    postalCode: basics.location?.postalCode,
    city: basics.location?.city,
    countryCode: basics.location?.countryCode,
    region: basics.location?.region,
  });

  return stripEmptyStringValues({
    name: basics.name,
    label: basics.label,
    image: basics.image,
    email: basics.email,
    phone: basics.phone,
    url: basics.url,
    summary: basics.summary,
    location: Object.keys(location).length > 0 ? location : undefined,
    profiles:
      basics.profiles
        ?.map((profile) =>
          stripEmptyStringValues({
            network: profile.network,
            username: profile.username,
            url: profile.url,
          })
        )
        .filter((profile) => Object.keys(profile).length > 0) ?? undefined,
  });
}

const ISO_PARTIAL_DATE_RE = /^\d{4}(?:-\d{2}(?:-\d{2})?)?$/;
const DATE_FIELDS = new Set(["startDate", "endDate", "date", "releaseDate"]);

/**
 * Converts a stored date to a JSON Resume ISO 8601 partial date (YYYY, YYYY-MM, YYYY-MM-DD).
 * Text that isn't a date is returned unchanged.
 */
function toJsonResumeDate(value: string): string {
  const parsed = parseMonth(value);
  if (!parsed || ISO_PARTIAL_DATE_RE.test(value.trim())) return value.trim();
  const { year, month } = parsed;
  return month === null ? String(year) : `${year}-${String(month + 1).padStart(2, "0")}`;
}

/** An entry as JSON Resume writes it: no ids, bullets as strings, ISO dates. */
export function exportEntry<T extends { id: string }>(entry: T): Record<string, unknown> {
  const { id: _id, ...rest } = entry;
  const exported: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(rest)) {
    if (key === "highlights" && Array.isArray(value)) {
      exported[key] = (value as ResumeHighlight[]).map((highlight) => highlight.text);
      continue;
    }

    if (typeof value === "string" && DATE_FIELDS.has(key)) {
      exported[key] = toJsonResumeDate(value);
      continue;
    }

    exported[key] = value;
  }

  return exported;
}

/** An entry as a file holds it, where `current` or a missing end date stands for "Present". */
function fileEntry<T extends { id: string; startDate?: string; endDate?: string }>(
  entry: T,
  job: boolean
): Record<string, unknown> {
  const exported = exportEntry(entry);
  if (entry.endDate && isPresent(entry.endDate)) {
    delete exported.endDate;
    if (!job || !entry.startDate) exported.current = true;
  } else if (job && entry.startDate && !entry.endDate) {
    exported.current = false;
  }
  return exported;
}

function stripIds<T extends { id: string; startDate?: string; endDate?: string }>(
  entries: T[] | undefined,
  job = false
): Array<Record<string, unknown>> | undefined {
  if (!entries || entries.length === 0) {
    return undefined;
  }

  return entries.map((entry) => fileEntry(entry, job));
}

function isEmptyValue(value: unknown): boolean {
  return (
    value === undefined ||
    value === "" ||
    (Array.isArray(value) && value.length === 0) ||
    (isRecord(value) && Object.keys(value).length === 0)
  );
}

function pruneEmpty(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(pruneEmpty).filter((entry) => !isEmptyValue(entry));
  }

  if (isRecord(value)) {
    return Object.fromEntries(
      Object.entries(value)
        .map(([key, entry]) => [key, pruneEmpty(entry)] as const)
        .filter(([, entry]) => !isEmptyValue(entry))
    );
  }

  return value;
}

export function exportJsonResumeDocument(resume: ResumeSchema): Record<string, unknown> {
  const normalized = normalizeResume(resume);

  return pruneEmpty({
    basics: exportBasics(normalized.basics),
    work: stripIds<ResumeWork>(normalized.work, true),
    volunteer: stripIds<ResumeVolunteer>(normalized.volunteer),
    education: stripIds<ResumeEducation>(normalized.education),
    awards: stripIds<ResumeAward>(normalized.awards),
    certificates: stripIds<ResumeCertificate>(normalized.certificates),
    publications: stripIds<ResumePublication>(normalized.publications),
    skills: stripIds<ResumeSkill>(normalized.skills),
    languages: stripIds<ResumeLanguage>(normalized.languages),
    interests: stripIds<ResumeInterest>(normalized.interests),
    references: stripIds<ResumeReference>(normalized.references),
    projects: stripIds<ResumeProject>(normalized.projects),
  }) as Record<string, unknown>;
}

export function exportJsonResumeString(resume: ResumeSchema): string {
  return JSON.stringify(exportJsonResumeDocument(resume), null, 2);
}
