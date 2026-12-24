import { toHighlights } from "../resume/ids.ts";
import type {
  ResumeAward,
  ResumeBasics,
  ResumeCertificate,
  ResumeEducation,
  ResumeLanguage,
  ResumeLocation,
  ResumeProfile,
  ResumeProject,
  ResumePublication,
  ResumeReference,
  ResumeSchema,
  ResumeSkill,
  ResumeVolunteer,
  ResumeWork,
} from "../types/resume.ts";
import { EMPTY_RESUME } from "../types/resume.ts";
import { type Entry, readEntries } from "./entries.ts";
import {
  EMAIL_RE,
  findUrls,
  isBullet,
  isLabelled,
  isProse,
  joinLines,
  PHONE_RE,
  stripBullet,
  takeDates,
  URL_RE,
  unwrap,
  urlsOnly,
  wordCount,
} from "./lines.ts";
import type { SectionType } from "./section-keywords.ts";
import { SECTION_KEYWORDS } from "./section-keywords.ts";

export interface ParseResult {
  data: ResumeSchema;
  confidence: number;
  rawSections: Record<string, string>;
}

// ─── Sections ──────────────────────────────────────────────────────────────

function normalize(text: string): string {
  return text
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/\u00a0/g, " ") // non-breaking space
    .replace(/[\u2000-\u200b\u202f\u205f\u3000]/g, " ")
    .replace(/[^\S\n]+/g, " ") // collapse inline whitespace
    .replace(/\n{3,}/g, "\n\n") // max two blank lines
    .trim();
}

const SECTIONS = Object.entries(SECTION_KEYWORDS) as [SectionType, string[]][];
const SECTION_OF = new Map(SECTIONS.flatMap(([type, words]) => words.map((word) => [word, type])));
/** "Skills: …" or "Skills - …". A hyphenated word such as "Research-driven" is not one. */
const INLINE_HEADING_RE = new RegExp(
  `^[^a-z0-9]*(${[...SECTION_OF.keys()].join("|")})(?:\\s*[:|]|\\s+[-–—])\\s*(.+)$`,
  "i"
);

/** Sections made of entries, where a "Tools: …" line belongs to the entry it sits in. */
const ENTRY_SECTIONS = new Set(["work", "volunteer", "education", "projects"]);

/** The section a line starts, and any text that follows its heading on the line. */
function readHeading(line: string, current: string): { section: SectionType; text: string } | null {
  // "• Research" is a bullet; "*** Skills ***" is a decorated heading.
  if (/^[•‣◦▪●○■\uf0a7\uf0b7·*-]\s/.test(line)) return null;
  const words =
    line
      .toLowerCase()
      .match(/[a-z0-9]+/g)
      ?.join(" ") ?? "";
  const whole = SECTION_OF.get(words);
  if (whole) return { section: whole, text: "" };

  const [, heading = "", text = ""] = INLINE_HEADING_RE.exec(line) ?? [];
  const section = SECTION_OF.get(heading.toLowerCase());
  // "Portfolio: <address>" is a link, not the start of a section.
  if (!section || urlsOnly(text).length) return null;
  // Under "Skills", "Tools: …" and "Languages: …" are groups of skills.
  if (current === "skills" && (section === "skills" || section === "languages")) return null;
  if (ENTRY_SECTIONS.has(current) && /^(?:tools|technologies)$/i.test(heading)) return null;
  return { section, text };
}

function splitIntoSections(text: string): Record<string, string> {
  const sections: Record<string, string[]> = {};
  let current = "header";
  for (const line of text.split("\n")) {
    const heading = readHeading(line.trim(), current);
    if (heading) current = heading.section;
    sections[current] ??= [];
    sections[current]?.push(heading ? heading.text : line);
  }
  return Object.fromEntries(
    Object.entries(sections)
      .map(([section, lines]) => [section, unwrap(lines.join("\n").trim())] as const)
      .filter(([, content]) => content)
  );
}

// ─── Places ────────────────────────────────────────────────────────────────

const COUNTRY_CODES: Record<string, string> = {
  australia: "AU",
  canada: "CA",
  france: "FR",
  germany: "DE",
  india: "IN",
  uk: "GB",
  "united kingdom": "GB",
  "united states": "US",
  usa: "US",
};

/** Every country by its English name. */
const COUNTRIES = new Set(
  (() => {
    const names = new Intl.DisplayNames(["en"], { type: "region", fallback: "none" });
    const letters = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];
    return letters.flatMap((a) => letters.map((b) => names.of(a + b)?.toLowerCase()));
  })()
);
for (const name of ["czech republic", "england", "scotland", "turkey", "uae", "uk", "usa", "wales"])
  COUNTRIES.add(name);

/** The two or three parts of "City, Region" or "City, Region, Country", whatever they name. */
function placeParts(text: string): string[] | null {
  const parts = text.split(",").map((part) => part.trim());
  const isPlace =
    (parts.length === 2 || parts.length === 3) &&
    parts.every(
      (part) => /^\p{Lu}[\p{L}\s.'’-]*(?: \d{5}(?:-\d{4})?)?$/u.test(part) && wordCount(part) <= 4
    );
  return isPlace ? parts : null;
}

/** Whether text ends as a place does, in a country or a two-letter region: "Austin, TX 78701". */
function isPlace(text: string): boolean {
  const last = placeParts(text)?.at(-1) ?? "";
  return COUNTRIES.has(last.toLowerCase()) || /^[A-Z]{2}(?: [\d-]+)?$/.test(last);
}

/** A name in capitals, as a city's is: "Berlin", "New York". */
const isCity = (text: string) => /^\p{Lu}[\p{L}.'’-]*(?:\s\p{Lu}[\p{L}.'’-]*){0,3}$/u.test(text);

/** Two or three such names, such as "Austin, Texas". "Writer, Editor" looks the same. */
const mayBePlace = (text: string) => Boolean(placeParts(text)?.every(isCity));

function readPlace(text: string): ResumeLocation {
  const [city = text, ...rest] = placeParts(text) ?? [];
  const country = COUNTRY_CODES[rest.at(-1)?.toLowerCase() ?? ""];
  if (country) rest.pop();
  return {
    city,
    ...(rest.length ? { region: rest.join(", ") } : {}),
    ...(country ? { countryCode: country } : {}),
  };
}

// ─── Header ────────────────────────────────────────────────────────────────

const normalizeProfileUrl = (url: string) => (/^https?:\/\//i.test(url) ? url : `https://${url}`);

function parseProfile(url: string): ResumeProfile | null {
  const normalizedUrl = normalizeProfileUrl(url);
  let parsedUrl: URL;

  try {
    parsedUrl = new URL(normalizedUrl);
  } catch {
    return null;
  }

  const hostname = parsedUrl.hostname.toLowerCase().replace(/^www\./, "");
  const pathParts = parsedUrl.pathname.split("/").filter(Boolean);
  const profileNetworks: Array<{ host: string; network: string; pathIndex?: number }> = [
    { host: "linkedin.com", network: "LinkedIn", pathIndex: 1 },
    { host: "github.com", network: "GitHub" },
    { host: "gitlab.com", network: "GitLab" },
    { host: "x.com", network: "X" },
    { host: "twitter.com", network: "Twitter" },
  ];

  const match = profileNetworks.find(
    (profile) => hostname === profile.host || hostname.endsWith(`.${profile.host}`)
  );
  if (!match) return null;

  const username = pathParts[match.pathIndex ?? 0] ?? "";
  if (!username) return null;

  return {
    id: "",
    network: match.network,
    username,
    url: normalizedUrl,
  };
}

const BARE_URL_RE =
  /^(?:[a-z]+\s*:\s*)?((?:[a-z0-9-]+\.)+(?:com|dev|io|net|org|me|co|app|design|page|site|xyz|in|uk|de)(?:\/\S*)?)$/i;
/** A number alone, whether or not it is spaced as a phone number. */
const NUMBER_RE = /^\+?\(?\+?\d[\d\s().-]{5,}\d$/;
/** Words that say which contact stands beside them. */
const LABEL =
  "(?:e-?mail|phone(?: number)?|mobile(?: number)?|mob|tel|cell|contact|whatsapp|linkedin|github|website|portfolio|address|location|web|home|work|office)";
/** A label on its own: "T:", "Phone", "(mobile)". */
const LABEL_RE = new RegExp(`^(?:${LABEL}|\\(${LABEL}\\)|\\p{L})?[.:]*$`, "iu");
const LABELLED_CONTACT_RE = new RegExp(`^${LABEL}[.:]+\\s*|\\s*\\(${LABEL}\\)$`, "gi");
const TITLE_RE = /^(?:curriculum vitae|cv|r[eé]sum[eé])$/i;

/** A line above the first section, with its contact details taken out. */
interface HeaderRow {
  words: string[];
  /** Whether contact details stood on it. */
  contact: boolean;
}

/**
 * Reads the lines above the first section. Contact details come out first. Of what is left, the
 * first line is the name and the headline stands beside or under it. Everything else is returned
 * as `rest`.
 */
function parseHeader(text: string): { basics: ResumeBasics; rest: string[] } {
  const emails: string[] = [];
  const phones: string[] = [];
  const urls: string[] = [];
  let location: ResumeLocation | undefined;
  let named = false;

  /** Moves what matches out of the pieces, and leaves the text around it. */
  const take = (pieces: string[], pattern: RegExp, found: string[]) =>
    pieces.flatMap((piece) => {
      found.push(...(piece.match(new RegExp(pattern, "gi")) ?? []));
      return piece.split(new RegExp(pattern, "i"));
    });

  const rows = text.split("\n").map((line): HeaderRow => {
    const before = emails.length + phones.length + urls.length;
    const words: string[] = [];
    for (const fragment of line.split(/[|•·]/)) {
      let pieces = take([fragment], URL_RE, urls);
      pieces = take(pieces, EMAIL_RE, emails);
      pieces = take(pieces, PHONE_RE, phones);
      for (const piece of pieces) {
        const text = piece.replace(/^[^\p{L}\p{N}(]+|[^\p{L}\p{N}.!?):]+$/gu, "");
        const word = text.replace(LABELLED_CONTACT_RE, "");
        const site = BARE_URL_RE.exec(word)?.[1];
        const number = word.replace(/^[\p{L} -]{1,15}[.:]+\s*/u, "");
        const mayPlace = isPlace(word) || (word !== text && (mayBePlace(word) || isCity(word)));
        if (LABEL_RE.test(word) || (pieces.length > 1 && word.endsWith(":"))) continue;
        if (site) urls.push(site);
        else if (NUMBER_RE.test(number)) phones.push(number);
        else if (named && !location && mayPlace) location = readPlace(word);
        else words.push(text);
        named ||= words.length > 0;
      }
    }
    return { words, contact: emails.length + phones.length + urls.length > before };
  });

  const filled = rows.filter((row) => row.words.length);
  // A house number starts a street, and "(she/her)" follows a name. "3D Artist" is a headline.
  const isTitle = (word: string) =>
    !/^(?:\(|\d+(?:[\s,]|[A-C]\b))/i.test(word) && !isProse(word) && !isLabelled(word);
  // The name is the first line of words, under a title such as "Curriculum Vitae".
  const above = filled.splice(
    0,
    filled.length > 1 && TITLE_RE.test(filled[0]?.words[0] ?? "") ? 1 : 0
  );
  const name = filled[0]?.words.shift() ?? "";
  const [beside, ...under] = filled;
  const prose = under.findIndex((row) => row.words.some(isProse));
  const lines = (prose < 0 ? under : under.slice(0, prose)).filter((row) =>
    row.words.some(isTitle)
  );
  const alone = lines.filter((row) => !row.contact);
  const headline =
    beside?.words.some(isTitle) && beside
      ? beside
      : (alone.find((row) => !row.words.every(mayBePlace)) ?? alone[0] ?? lines[0]);
  // Beside contact details only the first words are the headline: a city may follow.
  const label = headline?.words.filter(isTitle).slice(0, headline.contact ? 1 : undefined) ?? [];
  if (headline) headline.words = headline.words.filter((word) => !label.includes(word));

  // A place without a country: "Austin, Texas" anywhere, or "Berlin" beside contact details.
  for (const row of filled) {
    const place = row.words.find((word) => mayBePlace(word) || (row.contact && isCity(word)));
    if (location || !place) continue;
    location = readPlace(place);
    row.words = row.words.filter((word) => word !== place);
  }

  const [email = "", ...moreEmails] = emails;
  const [phone = "", ...morePhones] = phones;
  const links = [...new Set(urls)];
  return {
    basics: {
      name,
      label: label.join(" | "),
      email,
      phone,
      url: links[0] ?? "",
      location: location ?? {},
      // The first address is the website; any further one is listed with the links.
      profiles: links.flatMap(
        (url, index) =>
          parseProfile(url) ??
          (index ? { id: "", network: "", username: "", url: normalizeProfileUrl(url) } : [])
      ),
    },
    rest: [
      ...[...above, ...filled].map((row) => row.words.join(" | ")),
      ...new Set(
        [...moreEmails, ...morePhones].filter((spare) => spare !== email && spare !== phone)
      ),
    ].filter(Boolean),
  };
}

// ─── Entries ───────────────────────────────────────────────────────────────

/** A single date, or a range kept as text where a field holds only one date. */
const oneDate = ({ startDate, endDate }: Pick<Entry, "startDate" | "endDate">) =>
  endDate ? `${startDate} – ${endDate}` : startDate;

/**
 * Names a job from its heading: "Role — Company" on one line, or a company line then a role line,
 * with a place beside either.
 */
function readRole({ headings, datesUnderName }: Entry) {
  const [first = "", ...others] = headings;
  const rows = [first, ...others].map((line) => line.split(/\s+\|\s+/));
  const [top = [], second = []] = rows;
  // "Zalando SE — Berlin, Germany"
  const dashed = first.split(/\s+[—–-]\s+/);
  if (dashed.length === 2 && isPlace(dashed[1] ?? "")) rows[0] = dashed;

  // Beside the one name on the other line stands the place. Elsewhere it has to name its region.
  const cells = rows.flat();
  const two = top.length === 2 ? top : second;
  const isBeside = second.length > 0 && top.length + second.length === 3 && !datesUnderName;
  const beside = (isBeside && /^\p{Lu}/u.test(two[1] ?? "") && two[1]) || "";
  const hasNames = rows.length === 1 || cells.length > 2 || dashed.length === 2;
  const known = hasNames ? cells.slice(1).findLast(isPlace) : "";
  const location = isPlace(beside) ? beside : known || beside;
  const left = rows.map((row) => row.filter((cell) => cell !== location)).filter((r) => r.length);

  // One line, or one with the dates right under it, holds both names.
  if (left.length === 1 || datesUnderName || (left[0]?.length ?? 0) > 1) {
    const both = (left[0] ?? []).flatMap((cell) => cell.split(/\s+[—–-]\s+/));
    const [position = "", name = "", ...more] = both;
    const rest = [...more, ...left.slice(1).map((row) => row.join(" | "))];
    if (name) return { name, position, location, rest };
  }
  const [name = "", position = "", ...rest] = left.flat();
  return { name, position, location, rest };
}

function splitPrimaryAndSecondary(line: string): { primary: string; secondary: string } {
  const cleaned = stripBullet(line);
  const byMatch = cleaned.match(/^(.*)\s+by\s+(.+)$/i);

  if (byMatch) {
    return {
      primary: byMatch[1]?.trim() ?? cleaned,
      secondary: byMatch[2]?.trim() ?? "",
    };
  }

  const delimiterMatch = cleaned.match(/^(.*?)\s(?:[|–—-])\s(.*)$/);
  if (delimiterMatch) {
    return {
      primary: delimiterMatch[1]?.trim() ?? cleaned,
      secondary: delimiterMatch[2]?.trim() ?? "",
    };
  }

  const commaIndex = cleaned.lastIndexOf(",");
  if (commaIndex > -1) {
    return {
      primary: cleaned.slice(0, commaIndex).trim(),
      secondary: cleaned.slice(commaIndex + 1).trim(),
    };
  }

  return { primary: cleaned, secondary: "" };
}

/** An award or publication: a title, who gave or printed it, and everything else. */
function readCredit(entry: Entry) {
  const [first = "", ...headings] = entry.headings;
  // "Rossi E. Thermal limits. Nature Physics" is a citation, and stays whole.
  const isCitation = (first.match(/\p{L}\.,?\s+\p{Lu}/gu)?.length ?? 0) > 1;
  const { primary, secondary } = isCitation
    ? { primary: first, secondary: "" }
    : splitPrimaryAndSecondary(first);
  const by = secondary || (headings.shift() ?? "");
  const summary = [...headings, ...entry.notes, ...entry.bullets].join(" ");

  return { title: primary, by, summary, date: oneDate(entry) };
}

// ─── Section parsers ───────────────────────────────────────────────────────

const id = () => crypto.randomUUID();

function parseWork(text: string): ResumeWork[] {
  return readEntries(text, { paired: true }).map((entry) => {
    const { name, position, location, rest } = readRole(entry);
    const { startDate, endDate, notes, bullets } = entry;
    const [url = "", ...urls] = entry.urls;
    const summary = joinLines([...rest, ...notes, ...urls]);
    const highlights = toHighlights(bullets);
    return { id: id(), name, position, location, url, startDate, endDate, summary, highlights };
  });
}

/** A post is a job whose place has no field of its own. */
function parseVolunteer(text: string): ResumeVolunteer[] {
  return parseWork(text).map(({ name, location, summary, ...post }) => ({
    ...post,
    organization: name,
    summary: joinLines([location ?? "", summary ?? ""]),
  }));
}

const SCORE_PATTERNS = [
  /\b(?:cgpa|gpa|score)\b\s*[:=-]?\s*(\d{1,3}(?:\.\d{1,2})?(?:\s*\/\s*\d{1,3}(?:\.\d{1,2})?)?%?)/i,
  /(\d{1,3}(?:\.\d{1,2})?(?:\s*\/\s*\d{1,3}(?:\.\d{1,2})?)?%?)\s*(?:cgpa|gpa)\b/i,
];

/** A grade, and the line without it. Only the separators beside it go too. */
function findScore(line: string): { score: string; rest: string } | null {
  const match = SCORE_PATTERNS.map((pattern) => pattern.exec(line)).find(Boolean);
  if (!match) return null;
  const before = line.slice(0, match.index).replace(/[\s|,;·–—-]+$/, "");
  const after = line.slice(match.index + match[0].length).replace(/^[\s|,;·–—-]+/, "");
  return {
    score: (match[1] ?? "").replace(/\s*\/\s*/g, "/"),
    rest: `${before} ${after}`.replace(/\(\s*\)/g, "").trim(),
  };
}

function parseEducation(text: string): ResumeEducation[] {
  // In some layouts a bullet names the degree and the school follows it.
  const degreeFirst = isBullet(text);

  return readEntries(text, { paired: true }).map((entry) => {
    let score = "";
    const [headings, notes] = [entry.headings, entry.notes].map((lines) =>
      lines
        .map((line) => {
          const found = score ? null : findScore(line);
          score ||= found?.score ?? "";
          return found ? found.rest : line;
        })
        .filter(Boolean)
    ) as [string[], string[]];
    const [first = "", second = "", ...rest] = headings;

    return {
      id: id(),
      institution: degreeFirst ? second : first,
      studyType: degreeFirst ? first : second,
      // Education has no field for running text, so it follows the subject, where it prints.
      area: [...rest, ...notes, ...entry.bullets, ...entry.urls.slice(1)].join("; "),
      url: entry.urls[0] ?? "",
      startDate: entry.startDate,
      endDate: entry.endDate,
      score,
    };
  });
}

function parseAwards(text: string): ResumeAward[] {
  return readEntries(text).map((entry) => {
    const { title, by, summary, date } = readCredit(entry);
    const more = [summary, ...entry.urls].filter(Boolean).join(" ");
    return { id: id(), title, awarder: by, date, summary: more };
  });
}

function parsePublications(text: string): ResumePublication[] {
  return readEntries(text).map((entry) => {
    const { title, by, summary, date } = readCredit(entry);
    const [url = "", ...urls] = entry.urls;
    const more = [summary, ...urls].filter(Boolean).join(" ");
    return { id: id(), name: title, publisher: by, releaseDate: date, url, summary: more };
  });
}

function parseProjects(text: string): ResumeProject[] {
  return readEntries(text).map((entry) => {
    const [name = "", ...headings] = entry.headings;
    const [url = findUrls(entry.headings.join(" "))[0] ?? "", ...urls] = entry.urls;

    return {
      id: id(),
      name,
      description: joinLines([...headings, ...entry.notes, ...urls]),
      highlights: toHighlights(entry.bullets),
      url,
      startDate: entry.startDate,
      endDate: entry.endDate,
    };
  });
}

/** The parts of a list, except where a comma stands inside brackets. */
const splitList = (text: string) =>
  text
    .split(/[|,;•\n](?![^()\n]*\))|\s\/\s/)
    .map((part) => stripBullet(part.trim()).replace(/[.:;,]+$/, ""))
    .filter(Boolean);

/** A "Label: a, b" line is a group with its skills; any other word or phrase stands alone. */
function parseSkills(text: string): ResumeSkill[] {
  const seen = new Set<string>();
  return text.split("\n").flatMap((line) => {
    const [, label, list] = /^([^:]{1,40}):\s+(.+)$/.exec(stripBullet(line)) ?? [];
    if (label && list) return [{ id: id(), name: label.trim(), keywords: splitList(list) }];

    const names = splitList(line).filter((name) => !seen.has(name.toLowerCase()));
    for (const name of names) seen.add(name.toLowerCase());
    return names.map((name) => ({ id: id(), name, keywords: [] }));
  });
}

function parseLanguages(text: string): ResumeLanguage[] {
  return splitList(text).map((value) => {
    const match = /^(.+?)\s*(?:[-–—:]\s*(.+)|\(([^)]+)\))$/.exec(value);
    const language = match?.[1] ?? value;
    return { id: id(), language, fluency: match?.[2] ?? match?.[3] };
  });
}

/**
 * Each referee's lines. A new one starts with a name: after a gap, or after the contact details
 * that end the one before. An address or a number never names anyone.
 */
function parseReferences(text: string): ResumeReference[] {
  const referees: string[][] = [];
  let gap = true;
  for (const line of text.split("\n").map(stripBullet)) {
    const current = referees.at(-1);
    const [name = ""] = line.split(/\s*[|,]\s*/);
    const isName = /^\p{Lu}[^@\d:]*[^@\d:.!?]$/u.test(name) && wordCount(name) <= 4;
    const complete = gap || current?.some((l) => EMAIL_RE.test(l) || PHONE_RE.test(l));
    if (line && (!current || (isName && complete))) referees.push([line]);
    else if (line) current?.push(line);
    gap = !line;
  }

  return referees.map(([first = "", ...lines]) => {
    const { primary, secondary } = splitPrimaryAndSecondary(first);
    const reference = [secondary, ...lines].filter(Boolean).join(" ");
    return { id: id(), name: primary, reference: reference || undefined };
  });
}

function parseCertificates(text: string): ResumeCertificate[] {
  const entries: ResumeCertificate[] = [];
  for (const line of text.split("\n").map(stripBullet).filter(Boolean)) {
    const [url] = urlsOnly(line);
    const last = entries.at(-1);
    if (url && last && !last.url) {
      last.url = url;
      continue;
    }

    const dates = takeDates(line);
    const { primary, secondary } = splitPrimaryAndSecondary(dates?.rest ?? line);
    const issuer = secondary.replace(/^issued by\s+/i, "");
    entries.push({ id: id(), name: primary, issuer, date: dates ? oneDate(dates) : "" });
  }
  return entries;
}

// ─── Confidence score ──────────────────────────────────────────────────────

/** How much of the score each section found is worth. */
const SECTION_SCORES = {
  work: 15,
  education: 10,
  skills: 10,
  projects: 5,
  certificates: 4,
  languages: 3,
  interests: 2,
  references: 2,
  volunteer: 2,
  awards: 1,
  publications: 1,
} as const;

function calcConfidence({ basics, ...sections }: ResumeSchema): number {
  const contact =
    (basics.name ? 15 : 0) +
    (basics.email ? 12 : 0) +
    (basics.phone ? 8 : 0) +
    (basics.summary ? 10 : 0);
  return Object.entries(SECTION_SCORES).reduce(
    (score, [section, worth]) =>
      score + (sections[section as keyof typeof SECTION_SCORES]?.length ? worth : 0),
    contact
  );
}

// ─── Main entry point ──────────────────────────────────────────────────────

export async function parseResume(rawText: string): Promise<ParseResult> {
  const rawSections = splitIntoSections(normalize(rawText));
  const section = (type: SectionType | "header") => rawSections[type] ?? "";
  const { basics, rest } = parseHeader(section("header"));
  basics.summary = [joinLines(rest), section("summary")].filter(Boolean).join("\n");

  const data: ResumeSchema = {
    ...structuredClone(EMPTY_RESUME),
    basics,
    work: parseWork(section("work")),
    volunteer: parseVolunteer(section("volunteer")),
    education: parseEducation(section("education")),
    awards: parseAwards(section("awards")),
    certificates: parseCertificates(section("certificates")),
    publications: parsePublications(section("publications")),
    skills: parseSkills(section("skills")),
    languages: parseLanguages(section("languages")),
    interests: parseSkills(section("interests")),
    references: parseReferences(section("references")),
    projects: parseProjects(section("projects")),
  };
  return { data, confidence: calcConfidence(data), rawSections };
}
