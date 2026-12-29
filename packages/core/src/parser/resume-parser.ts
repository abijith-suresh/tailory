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
import { type Context, type NameOrder, readJobs } from "./jobs.ts";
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
import { endsAsName, isNameLabel, kindOf, stripNameLabel } from "./names.ts";
import { findCities, isCity, isPlace, mayBePlace, readPlace, splitPlace } from "./places.ts";
import type { SectionType } from "./section-keywords.ts";
import { HEADING_WORDS, QUALIFIERS, SECTION_KEYWORDS } from "./section-keywords.ts";

export interface ParseResult {
  data: ResumeSchema;
  confidence: number;
  /** The jobs whose company and role nothing tells apart, so they may be the wrong way round. */
  rolesUnsure?: string[];
  /** The headings of sections that no field fits. The summary holds them, with their text. */
  unplaced?: string[];
  rawSections: Record<string, string>;
}

export { isProse, MARKS, takeDates } from "./lines.ts";

// ─── Sections ──────────────────────────────────────────────────────────────

/** The marks past the 200th in a row. No line that is read has so many, and every pattern tries each. */
const LONG_RUN_RE = /(?<=[^\p{L}\p{N}\n\f]{200})[^\p{L}\p{N}\n\f]+/gu;

function normalize(text: string): string {
  return text
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/\u00a0/g, " ") // non-breaking space
    .replace(/[\u2000-\u200b\u202f\u205f\u3000]/g, " ")
    .replace(/[^\S\n\f]+/g, " ") // collapse inline whitespace
    .replace(LONG_RUN_RE, " ")
    .replace(/\n{3,}/g, "\n\n") // max two blank lines
    .trim();
}

const SECTIONS = Object.entries(SECTION_KEYWORDS) as [SectionType, string[]][];
const SECTION_OF = new Map(SECTIONS.flatMap(([type, words]) => words.map((word) => [word, type])));
const CLOSED_UP = new Map(
  [...SECTION_OF].map(([words, type]) => [words.replaceAll(" ", ""), type])
);
/** Headings that also start other lines: "Contact: …" and "Leadership — …". */
const ALONE = new Set(["contact", "activities", "leadership"]);
/** "Skills: …" or "Skills - …". A hyphenated word such as "Research-driven" is not one. */
const INLINE_HEADING_RE = new RegExp(
  `^[^a-z0-9]*(${[...SECTION_OF.keys()].filter((words) => !ALONE.has(words)).join("|")})(?:\\s*[:|]|\\s+[-–—])\\s*(.+)$`,
  "i"
);

/** Sections made of entries, where a "Tools: …" line belongs to the entry it sits in. */
const ENTRY_SECTIONS = new Set(["work", "volunteer", "education", "projects"]);

const wordsOf = (text: string) =>
  (text.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter((word) => word !== "and");

/** The section a heading names, whatever stands in front: "Relevant Research Experience". */
function namedSection(heading: string): SectionType | undefined {
  const words = wordsOf(heading);
  while (words.length) {
    // Letters set apart lose the space between words: "WORKEXPERIENCE".
    const section = SECTION_OF.get(words.join(" ")) ?? CLOSED_UP.get(words.join(""));
    if (section || !QUALIFIERS.has(words.shift() ?? "")) return section;
  }
  return undefined;
}

/** Whether a line is the name of a section, and nothing else. */
export const isSectionHeading = (line: string) =>
  !/[.,;]$/.test(line) && Boolean(namedSection(line));

/**
 * The section that a line set as a heading is about: "Career Experience" and "Experience
 * Highlights" hold jobs, and "Education & Training" goes by its first part.
 */
export function headingSection(heading: string): SectionType | undefined {
  const line = heading.replace(/\([^()]*\)/g, "");
  // "Beyond Work" holds none.
  if (wordCount(line) > 6 || /[.,;]$|^(?:# )?(?:beyond|outside|besides)\b/i.test(line))
    return undefined;
  const exact = namedSection(line);
  // "Training Coordinator" and "Community College" are who someone was, and where.
  if (exact || endsAsName(line)) return exact;
  const parts = line.split(/\s*(?:&|\/|,|\band\b)\s*/i).map(wordsOf);
  const topics = Object.entries(HEADING_WORDS) as [SectionType, string[]][];
  const topicOf = (word = "") => topics.find(([, words]) => words.includes(word))?.[0];
  const named = parts.map((words) =>
    words.some((word) => topicOf(word) === "volunteer")
      ? "volunteer"
      : // "Skills Summary" sums up skills.
        ([words.at(-1), words[0]].map(topicOf).find((topic) => topic && topic !== "summary") ??
        topicOf(words.at(-1)))
  );
  return named.find(Boolean);
}

/** Whether a line names a role, a company, a school or a degree, going by its words. */
export const namesEntry = (line: string) => kindOf(line) !== 0 || DEGREE_RE.test(line);

interface Heading {
  /** The section, or null for one Tailory has no place for. */
  section: SectionType | null;
  /** The text that follows the heading on its line. */
  text: string;
}

function readHeading(line: string, current: string, hasMarks: boolean): Heading | null {
  // "• Research" is a bullet; "*** Skills ***" is a decorated heading.
  if (/^[•‣◦▪●○■\uf0a7\uf0b7·*-]\s/.test(line)) return null;
  const isMarked = line.startsWith("# ");
  // Once headings are marked, "Achievements:" without a mark belongs to a job.
  const whole = isMarked ? headingSection(line) : hasMarks ? undefined : namedSection(line);
  if (whole) return { section: whole, text: "" };
  if (isMarked) return { section: null, text: line.slice(2) };

  const [, heading = "", text = ""] = INLINE_HEADING_RE.exec(line) ?? [];
  const section = SECTION_OF.get(heading.toLowerCase());
  // "Portfolio: <address>" is a link, not the start of a section.
  if (!section || urlsOnly(text).length) return null;
  // "Volunteer | 2023 – 2024" is a post.
  if (takeDates(text)?.rest === "") return null;
  // Under "Skills", "Tools: …" and "Languages: …" are groups of skills.
  if (current === "skills" && (section === "skills" || section === "languages")) return null;
  if (ENTRY_SECTIONS.has(current) && /^(?:tools|technologies)$/i.test(heading)) return null;
  return { section, text };
}

/** The text under each heading. `other` holds the sections whose heading has no place here. */
function splitIntoSections(text: string) {
  const sections: Record<string, string[]> = {};
  const other: string[][] = [];
  let lines: string[] = [];
  sections.header = lines;
  let current = "header";
  const hasMarks = /^# /m.test(text);
  for (const line of text.split("\n")) {
    // What stands above the first heading of a column belongs to the header.
    const heading =
      line === "\f" ? { section: "header", text: "" } : readHeading(line.trim(), current, hasMarks);
    if (!heading) {
      lines.push(line);
      continue;
    }
    if (heading.section) {
      current = heading.section;
      lines = sections[current] ??= [];
    } else {
      current = "other";
      lines = [];
      other.push(lines);
    }
    lines.push(heading.text);
  }

  const joined = (content: string[]) => unwrap(content.join("\n").trim());
  return {
    sections: Object.fromEntries(
      Object.entries(sections)
        .map(([section, content]) => [section, joined(content)] as const)
        .filter(([, content]) => content)
    ),
    other: other.map(joined),
    unplaced: other.map(([heading = ""]) => heading),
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
  "(?:e-?mail|phone(?: number)?|mobile(?: number)?|mob|tel|cell|contact|whatsapp|linkedin|github|website|portfolio|address|location|web|home|work|office|(?:full )?name)";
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
function parseHeader(text: string, cities: Set<string>): { basics: ResumeBasics; rest: string[] } {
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
        const mayPlace =
          isPlace(word) ||
          cities.has(word) ||
          (word !== text && (mayBePlace(word) || isCity(word)));
        if (LABEL_RE.test(word) || (pieces.length > 1 && word.endsWith(":"))) continue;
        if (site) urls.push(site);
        else if (NUMBER_RE.test(number)) phones.push(number);
        else if (named && !location && mayPlace) location = readPlace(word);
        else {
          words.push(text);
          // "12 Oak Lane, Austin, TX 78701" stays whole and says where the person lives.
          const { place } = splitPlace(/^\d/.test(word) ? word : "");
          if (place) location ??= readPlace(place);
        }
        named ||= words.length > 0;
      }
    }
    return { words, contact: emails.length + phones.length + urls.length > before };
  });

  const filled = rows.filter((row) => row.words.length);
  // A street has a house number, and "(she/her)" follows a name. "3D Artist" is a headline.
  const isTitle = (word: string) =>
    !/^(?:\(|\d+(?:[\s,]|[A-C]\b))|\s\d+[a-z]?,/i.test(word) && !isProse(word) && !isLabelled(word);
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
  // "Austin, Texas" is where the person lives, and so is "Leeds" beside a phone number.
  const isHome = (word: string, contact: boolean) =>
    kindOf(word) <= 0 && (mayBePlace(word) || (contact && wordCount(word) === 1));
  const isHeadline = ({ words, contact }: HeaderRow) =>
    words.some((word) => isTitle(word) && !isHome(word, contact));
  const headline =
    beside && isHeadline(beside)
      ? beside
      : (alone.find((row) => !row.words.every(mayBePlace)) ?? lines.find(isHeadline));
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

function splitPrimaryAndSecondary(line: string): { primary: string; secondary: string } {
  const cleaned = stripBullet(line);
  const byMatch = cleaned.match(/^(.*)\s+by\s+(.+)$/i);

  if (byMatch) {
    return {
      primary: byMatch[1]?.trim() ?? cleaned,
      secondary: byMatch[2]?.trim() ?? "",
    };
  }

  const delimiterMatch = cleaned.match(/^(.*?)\s[|·–—-]\s(.*)$/);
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

/** "Nwosu, A., de Wit, H. and Bello T": surnames, each with initials. */
const AUTHOR =
  "(?:(?:van|von|de|der|di|la)\\s)*\\p{Lu}[\\p{L}'’-]+,?\\s\\p{Lu}(?:\\.?[\\s-]?\\p{Lu}){0,2}\\b\\.?";
/** Authors, then a title, then who printed it. */
const CITATION_RE = new RegExp(
  `^(${AUTHOR}(?:(?:,|;|\\s(?:and|&))+\\s${AUTHOR})*(?:,? et al)?)[.,:]*\\s+[“"]?(.{3,}?[^.\\s]{2})[.?”"]+\\s+(.+?)\\.?$`,
  "u"
);

/** An award or publication: a title, who gave or printed it, and everything else. */
function readCredit(entry: Entry) {
  const [first = "", ...headings] = entry.headings;
  const [, authors, name = "", printer = ""] = CITATION_RE.exec(first) ?? [];
  if (authors) {
    const summary = [authors, ...headings, ...entry.notes, ...entry.bullets].join(" ");
    return { title: name, by: printer, summary, date: oneDate(entry) };
  }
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

/** Jobs, and what the section says about whether the company or the role comes first. */
function parseWork(text: string, context: Context, orders?: NameOrder[]) {
  const read = readJobs(readEntries(text, { paired: true }), context, orders);
  const unsure: string[] = [];
  const work = read.jobs.map((job): ResumeWork => {
    const { entry, name, position, location, rest } = job;
    const { startDate, endDate, notes, bullets } = entry;
    const [url = "", ...urls] = entry.urls;
    const summary = joinLines([...rest, ...notes, ...urls]);
    const highlights = toHighlights(bullets);
    const key = id();
    if (job.unsure) unsure.push(key);
    return { id: key, name, position, location, url, startDate, endDate, summary, highlights };
  });
  return { work, unsure, orders: read.orders };
}

/** A post is a job whose place has no field of its own. It names things in the order jobs do. */
function parseVolunteer(text: string, context: Context, orders: NameOrder[]): ResumeVolunteer[] {
  return parseWork(text, context, orders).work.map(({ name, location, summary, ...post }) => ({
    ...post,
    organization: name,
    summary: joinLines([location ?? "", summary ?? ""]),
  }));
}

const SCORE_PATTERNS = [
  /\b(?:cgpa|gpa|score|grade(?=\s*:))\b\s*[:=-]?\s*(\d{1,3}(?:\.\d{1,2})?(?:\s*\/\s*\d{1,3}(?:\.\d{1,2})?)?%?)(?![\w:])/i,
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

const DEGREE_RE =
  /\b(?:bachelors?|masters?|doctor(?:ate)?|diploma|associate|ph\.?d|[bm]\.?(?:a|s|sc|eng|ed|com|tech|phil|arch|res|b\.?a|f\.?a|p\.?h|s\.?n|s\.?w)|ll\.?[bm]|j\.?d|a\.?a\.?s?|pgce|a-levels?)\b/i;

const SCHOOL_RE = /universi|college|school|institut|academ(?:y|ia)|polytechnic|conservator/i;

function parseEducation(text: string): ResumeEducation[] {
  const entries = readEntries(text, { paired: true });
  const reads = (line = "") =>
    isNameLabel(line) ? kindOf(line) : Number(DEGREE_RE.test(line)) - Number(SCHOOL_RE.test(line));
  const lean = entries
    .filter(({ headings }) => headings[1])
    .reduce((sum, { headings }) => sum + reads(headings[0]) - reads(headings[1]), 0);
  // In some layouts a bullet names the degree and the school follows it.
  const degreeFirst = isBullet(text) || lean > 0;
  /** "BSc Geology, University of Lagos" as a school and its degree. */
  const split = (line: string) => {
    const { name, place } = splitPlace(line);
    const dashed = line.split(/\s[|·—–-]\s/);
    const cells = name.split(", ");
    const last = cells.at(-1) ?? "";
    // "Master of Music, Violin, University of Redlands"
    const named = SCHOOL_RE.test(last) && cells[1] ? [cells.slice(0, -1).join(", "), last] : cells;
    const parts = dashed.length === 2 ? dashed : named;
    const degree = parts.findIndex((part) => DEGREE_RE.test(part));
    const at = degree < 0 && SCHOOL_RE.test(parts[1] ?? "") ? 0 : degree;
    if (parts.length !== 2 || at < 0) return null;
    const school =
      dashed.length === 2 ? parts[1 - at] : [parts[1 - at], place].filter(Boolean).join(", ");
    return { school: school ?? "", degree: parts[at] ?? "" };
  };

  return entries.map((entry) => {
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
    const [line = "", next = "", ...others] = headings.map(stripNameLabel);
    const pair = split(line);
    // "MSc Physics, University of Oslo" says it all, and a department may stand under it.
    const both =
      pair && (!next || (SCHOOL_RE.test(pair.school) && !SCHOOL_RE.test(next))) ? pair : null;
    const [first, second] = [line, next].map((heading) => heading.replaceAll(" | ", ", "));
    const rest = both && next ? [next, ...others] : others;

    return {
      id: id(),
      institution: both?.school ?? (degreeFirst ? second : first) ?? "",
      studyType: both?.degree ?? (degreeFirst ? first : second),
      // Education has no field for running text, so it follows the subject, where it prints.
      area: [...rest, entry.place, ...notes, ...entry.bullets, ...entry.urls.slice(1)]
        .filter(Boolean)
        .join("; "),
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

/** "1. Rossi, E. …" and "[2] …": each number starts a citation, however many lines it takes. */
const CITATION_NUMBER_RE = /^(?:\d{1,3}[.)]|\[\d{1,3}\])\s+/;

function parsePublications(text: string): ResumePublication[] {
  const lines = text.split("\n");
  const joined = CITATION_NUMBER_RE.test(text)
    ? lines
        .reduce(
          (all, line) =>
            `${all}${CITATION_NUMBER_RE.test(line) ? "\n" : " "}${line.replace(CITATION_NUMBER_RE, "")}`,
          ""
        )
        .trim()
    : text;
  return readEntries(joined).map((entry) => {
    const { title, by, summary, date } = readCredit(entry);
    const [url = "", ...urls] = entry.urls;
    const more = [summary, ...urls].filter(Boolean).join(" ");
    return { id: id(), name: title, publisher: by, releaseDate: date, url, summary: more };
  });
}

function parseProjects(text: string): ResumeProject[] {
  return readEntries(text).map((entry) => {
    const [first = "", ...others] = entry.headings;
    // "Chess Engine | C++, Python"
    const [name = "", ...beside] = first.split(/\s+\|\s+/);
    const [url = findUrls(entry.headings.join(" "))[0] ?? "", ...urls] = entry.urls;
    const headings = [beside.filter((cell) => cell !== url).join(" | "), ...others];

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

/** A "Label: a, b" line is a group with its names; any other word or phrase stands alone. */
function parseGroups(text: string): ResumeSkill[] {
  const seen = new Set<string>();
  return text.split("\n").flatMap((line) => {
    // "Tools: SQL, Python", or a column of labels: "Tools | SQL, Python".
    const [, label, list] =
      /^([^:|,]{1,40})(?::\s+(.+)| \| ([^|]+,[^|]+))$/.exec(stripBullet(line)) ?? [];
    if (label && list) return [{ id: id(), name: label.trim(), keywords: splitList(list) }];

    const names = splitList(line).filter((name) => !seen.has(name.toLowerCase()));
    for (const name of names) seen.add(name.toLowerCase());
    return names.map((name) => ({ id: id(), name, keywords: [] }));
  });
}

/** Skills a file lists without a group are one group without a name, not a group each. */
function parseSkills(text: string): ResumeSkill[] {
  const groups = parseGroups(text);
  const alone = groups.filter((group) => !group.keywords?.length);
  const [first] = alone;
  if (!first) return groups;
  const together = { ...first, name: "", keywords: alone.map((group) => group.name ?? "") };
  return groups.flatMap((group) => {
    if (group === first) return [together];
    return group.keywords?.length ? [group] : [];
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
  // A certificate with its issuer on the next line does so throughout, each with a date. One with
  // an issuer or a date beside its name is a line of its own.
  const read = readEntries(text);
  const [first] = read;
  const [line = ""] = text.split("\n");
  const isAlone = takeDates(line) || splitPrimaryAndSecondary(line).secondary;
  const isStacked =
    (read.length > 1 || !isAlone) &&
    read.every(
      ({ headings, bullets, startDate, endDate }) =>
        headings.length > 1 &&
        headings.length === first?.headings.length &&
        !bullets.length &&
        (startDate || endDate)
    );
  if (isStacked) {
    return read.map((entry) => {
      const [name = "", ...others] = entry.headings;
      const issuer = [...others, ...entry.notes]
        .join(", ")
        .replace(/^issued by\s+|,?(?: issued)?$/gi, "");
      return { id: id(), name, issuer, date: oneDate(entry), url: entry.urls[0] ?? "" };
    });
  }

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
  const text = normalize(rawText);
  const { sections: rawSections, other, unplaced } = splitIntoSections(text);
  const section = (type: SectionType) => rawSections[type] ?? "";
  const cities = findCities(text);
  // The name stands above the contact details, whichever column comes first.
  const header = [rawSections.header, rawSections.contact].filter(Boolean).join("\n");
  const { basics, rest } = parseHeader(header, cities);
  const context = { headline: basics.label ?? "", cities };
  const { work, orders, unsure } = parseWork(section("work"), context);

  // A section Tailory has no place for is kept whole, with its heading, where people see it.
  basics.summary = [joinLines(rest), section("summary"), ...other].filter(Boolean).join("\n");

  const data: ResumeSchema = {
    ...structuredClone(EMPTY_RESUME),
    basics,
    work,
    volunteer: parseVolunteer(section("volunteer"), context, orders),
    education: parseEducation(section("education")),
    awards: parseAwards(section("awards")),
    certificates: parseCertificates(section("certificates")),
    publications: parsePublications(section("publications")),
    skills: parseSkills(section("skills")),
    languages: parseLanguages(section("languages")),
    interests: parseGroups(section("interests")),
    references: parseReferences(section("references")),
    projects: parseProjects(section("projects")),
  };
  return {
    data,
    confidence: calcConfidence(data),
    ...(unsure.length ? { rolesUnsure: unsure } : {}),
    ...(unplaced.length ? { unplaced } : {}),
    rawSections,
  };
}
