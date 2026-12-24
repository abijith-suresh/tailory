import { toHighlights } from "../resume/ids.ts";
import type {
  ResumeAward,
  ResumeBasics,
  ResumeCertificate,
  ResumeEducation,
  ResumeInterest,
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
import type { SectionType } from "./section-keywords.ts";
import { SECTION_KEYWORDS } from "./section-keywords.ts";

export interface ParseResult {
  data: ResumeSchema;
  confidence: number;
  rawSections: Record<string, string>;
}

// ─── Text normalisation ────────────────────────────────────────────────────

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

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// ─── Section detection ─────────────────────────────────────────────────────

function isSectionHeading(line: string): SectionType | null {
  const cleaned = line
    .trim()
    .toLowerCase()
    .replace(/^[^a-z0-9]+|[^a-z0-9]+$/gi, "")
    .replace(/[^a-z0-9\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return null;
  for (const [sectionType, keywords] of Object.entries(SECTION_KEYWORDS)) {
    for (const kw of keywords) {
      if (cleaned === kw) {
        return sectionType as SectionType;
      }
    }
  }
  return null;
}

/** Sections made of entries, where a "Tools: …" line belongs to the entry it sits in. */
const ENTRY_SECTION_TYPES = new Set(["work", "volunteer", "education", "projects"]);
const IN_ENTRY_LABEL_RE = /^(?:tools|technologies)\b/i;

function detectSectionStart(line: string): { remainder: string; section: SectionType } | null {
  const trimmed = line.trim();
  // "• Research" is a bullet; "*** Skills ***" is a decorated heading.
  if (/^[•‣◦▪●○■\uf0a7\uf0b7·*-]\s/.test(trimmed)) return null;
  const directMatch = isSectionHeading(trimmed);

  if (directMatch && trimmed.length < 60) {
    return { section: directMatch, remainder: "" };
  }

  for (const [sectionType, keywords] of Object.entries(SECTION_KEYWORDS)) {
    for (const keyword of keywords) {
      // "Skills: …" or "Skills - …". A hyphenated word such as "Research-driven" is not one.
      const pattern = new RegExp(
        `^[^A-Za-z0-9]*${escapeRegExp(keyword)}(?:\\s*[:|]|\\s+[\\-–—])\\s*(.+)$`,
        "i"
      );
      const remainder = trimmed.match(pattern)?.[1]?.trim();

      // "Portfolio: <address>" is a link, not the start of a section.
      if (remainder && !urlsOnly(remainder)) {
        return { section: sectionType as SectionType, remainder };
      }
    }
  }

  return null;
}

function splitIntoSections(text: string): Record<string, string> {
  const lines = text.split("\n");
  const sections: Record<string, string> = {};
  let currentSection = "header";
  const currentLines: string[] = [];

  const flush = () => {
    const content = currentLines.join("\n").trim();
    if (content) {
      // Merge into existing section if it already exists
      if (sections[currentSection]) {
        sections[currentSection] += `\n${content}`;
      } else {
        sections[currentSection] = content;
      }
    }
    currentLines.length = 0;
  };

  for (const line of lines) {
    const trimmed = line.trim();
    const detected = detectSectionStart(trimmed);

    // "Languages: ..." is commonly used as a category label inside a
    // broader skills section. Keep that content with the skills block.
    const isSkillsCategory =
      Boolean(detected?.remainder) &&
      currentSection === "skills" &&
      detected?.section === "languages";
    const isEntryLabel =
      Boolean(detected?.remainder) &&
      ENTRY_SECTION_TYPES.has(currentSection) &&
      IN_ENTRY_LABEL_RE.test(trimmed);

    if (detected && !isSkillsCategory && !isEntryLabel) {
      flush();
      currentSection = detected.section;

      if (detected.remainder) {
        currentLines.push(detected.remainder);
      }
    } else {
      currentLines.push(line);
    }
  }
  flush();

  return sections;
}

// ─── Field extractors ──────────────────────────────────────────────────────

const EMAIL_RE = /[\w.+-]+@[\w-]+\.[a-z]{2,}/i;
const PHONE_RE =
  /(?:(?:\+\d{1,3}[\s.-]?(?:\(\d{1,4}\)[\s.-]?)?(?:\d[\s().-]?){6,13}\d)|(?:\(?\d{2,4}\)?[\s.-]\d{2,4}[\s.-]\d{2,4}))(?:\s*(?:ext\.?|x)\s*\d{1,6}\b)?/i;
const URL_RE = /https?:\/\/[^\s,)]+|(?:www|linkedin|github)\.[^\s,)]+/i;
const MONTH_PATTERN =
  "\\b(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\\b\\.?";
// Plausible years only, so counts like "10000 users" or "2500 dollars" are not dates.
const YEAR_PATTERN = "\\b(?:19|20)\\d{2}\\b";
const DAY_PATTERN = "\\b(?:0?[1-9]|[12]\\d|3[01])(?:st|nd|rd|th)?\\b";
/** A year, or the short '19. */
const ANY_YEAR_PATTERN = `(?:${YEAR_PATTERN}|['’‘]\\d{2}\\b)`;
const DATE_TOKEN_PATTERN = `(?:${[
  // "March 2021", "Jan '19", "15 March 2017"
  `(?:${DAY_PATTERN}[\\s-]+)?${MONTH_PATTERN}[\\s,]*${ANY_YEAR_PATTERN}`,
  // "March 15, 2017"
  `${MONTH_PATTERN}\\s+${DAY_PATTERN},?\\s+${YEAR_PATTERN}`,
  `\\b(?:Q[1-4]|Spring|Summer|Autumn|Fall|Winter)\\s+${ANY_YEAR_PATTERN}`,
  `\\b(?:0?[1-9]|1[0-2])/${YEAR_PATTERN}`,
  `${YEAR_PATTERN}(?:-(?:0[1-9]|1[0-2])(?:-\\d{2})?\\b)?`,
  "\\b(?:Present|Current|Now|Ongoing|(?:Till|To) (?:date|now))\\b",
].join("|")})`;
/** The "14" of "2012-14" or "2012/14". "2012-10" is October. */
const SHORT_END_PATTERN = `(?:(?:(?<=${YEAR_PATTERN}\\s?[-–—]\\s?)(?!0|1[0-2])|(?<=${YEAR_PATTERN}/))\\d{2}(?=\\s*(?:$|[|,;)])))`;
const DATE_RANGE_RE = new RegExp(
  `(${DATE_TOKEN_PATTERN})\\s*([-–—/]|\\bto\\b)\\s*(${DATE_TOKEN_PATTERN}|${SHORT_END_PATTERN})`,
  "i"
);
const ENDS_WITH_DATE_RE = new RegExp(`(?<=^|[\\s|,;(–—-])${DATE_TOKEN_PATTERN}\\)?$`, "i");
/** A preposition that leads into a date, as a sentence does: "in May 2021". */
const LEADS_INTO_DATE_RE =
  /\b(?:in|on|at|of|to|by|for|from|since|during|until|till|before|after|through|between)\s*$/i;
// One date counts only where it is set apart: at either end of a line, or beside a separator.
// "Census 2020 dashboard" is a name.
const LONE_DATE_RE = new RegExp(
  `(?<=^\\W*|[|,;(–—]\\s*|\\s-\\s)${DATE_TOKEN_PATTERN}|${DATE_TOKEN_PATTERN}(?=\\W*$|\\s*[|,;)–—]|\\s-\\s)`,
  "i"
);
const YEAR_RE = new RegExp(ANY_YEAR_PATTERN);
const BULLET_RE = /^(?:[•‣◦▪●○■\uf0a7\uf0b7*-]\s*|[–·]\s+)/;
/** A whole first word in lower case, as a sentence carries on. "iOS" and "eBay" are names. */
const STARTS_LOWER_RE = /^[a-z]+(?=[\s,.;:!?)]|$)/;
const COMPANY_END_RE = /\b(?:inc|ltd|llc|co|corp|gmbh)\.$/i;
/** A line that says what it lists, such as "Stack: …". */
const LABELLED_RE = /^[A-Za-z][A-Za-z /&]{1,24}:\s/;
const LOCATION_SPLIT_RE = /[|•·]/;
const LOCATION_REJECT_RE =
  /\b(remote|hybrid|relocate|engineer|developer|manager|director|lead|university|college|school|corp|inc|llc|ltd|company)\b/i;
const EDUCATION_SCORE_PATTERNS = [
  /\b(?:cgpa|gpa|score)\b\s*[:=-]?\s*(\d{1,3}(?:\.\d{1,2})?(?:\s*\/\s*\d{1,3}(?:\.\d{1,2})?)?%?)/i,
  /(\d{1,3}(?:\.\d{1,2})?(?:\s*\/\s*\d{1,3}(?:\.\d{1,2})?)?%?)\s*(?:cgpa|gpa)\b/i,
];
const COUNTRY_CODE_ALIASES: Record<string, string> = {
  australia: "AU",
  canada: "CA",
  france: "FR",
  germany: "DE",
  greatbritain: "GB",
  india: "IN",
  uk: "GB",
  unitedkingdom: "GB",
  unitedstates: "US",
  usa: "US",
};

function extractEmail(text: string): string {
  return EMAIL_RE.exec(text)?.[0] ?? "";
}

function extractPhone(text: string): string {
  return PHONE_RE.exec(text)?.[0] ?? "";
}

function extractUrl(text: string): string {
  return URL_RE.exec(text)?.[0] ?? "";
}

function extractUrls(text: string): string[] {
  const matches = text.match(new RegExp(URL_RE.source, "gi")) ?? [];
  const seen = new Set<string>();

  return matches.filter((url) => {
    const key = url.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function normalizeProfileUrl(url: string): string {
  return /^https?:\/\//i.test(url) ? url : `https://${url}`;
}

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

/** "14" after "2012" is 2014, and "02" after "1998" is 2002. */
function fullEndYear(start: string, end: string): string {
  if (!/^\d{2}$/.test(end)) return end;
  const from = Number(YEAR_RE.exec(start)?.[0]);
  const year = from - (from % 100) + Number(end);
  return String(year < from ? year + 100 : year);
}

/** The first range on a line. After "/", a short year is only the next one, as in "2015/16". */
function findRange(line: string): RegExpExecArray | null {
  const range = DATE_RANGE_RE.exec(line);
  const [, start = "", separator, end = ""] = range ?? [];
  const isMonth =
    separator === "/" &&
    /^\d{2}$/.test(end) &&
    Number(fullEndYear(start, end)) !== Number(YEAR_RE.exec(start)?.[0]) + 1;
  return isMonth ? null : range;
}

/** Whether a line ends with one date that doesn't belong to a sentence, such as "… May 2024". */
function endsWithDate(line: string): boolean {
  const date = ENDS_WITH_DATE_RE.exec(line);
  return Boolean(
    date && YEAR_RE.test(date[0]) && !LEADS_INTO_DATE_RE.test(line.slice(0, date.index))
  );
}

/** A line with its dates taken out, or null when it names none. */
function takeDates(line: string): { startDate: string; endDate: string; rest: string } | null {
  const range = findRange(line);
  const match = range ?? LONE_DATE_RE.exec(line);
  // "Present" on its own, with no year, is a word like any other.
  if (!match || !YEAR_RE.test(match[0])) return null;

  const rest = `${line.slice(0, match.index)} ${line.slice(match.index + match[0].length)}`
    .replace(/\(\s*\)/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s|,;:·–—-]+|[\s|,;:·–—-]+$/g, "");

  const startDate = (range ? range[1] : match[0])?.trim() ?? "";
  return { startDate, endDate: fullEndYear(startDate, range?.[3]?.trim() ?? ""), rest };
}

function isBulletLine(line: string): boolean {
  return BULLET_RE.test(line);
}

function isDateLine(line: string): boolean {
  return takeDates(line) !== null;
}

/** The addresses on a line that holds nothing else, or null. */
function urlsOnly(line: string): string[] | null {
  const urls = extractUrls(line);
  if (urls.length === 0) return null;
  return /[A-Za-z0-9]/.test(line.replace(new RegExp(URL_RE.source, "gi"), "")) ? null : urls;
}

const wordCount = (line: string) => line.split(/\s+/).filter(Boolean).length;

/** A line that names something and says when, as against a sentence with a date in it. */
const isDatedHeading = (line: string) =>
  !/[.!?]$/.test(line) && (findRange(line) !== null || endsWithDate(line));

/** A sentence or part of a paragraph, as against a line that names something. */
function isProse(line: string): boolean {
  if (isDatedHeading(line)) return false;
  return (
    STARTS_LOWER_RE.test(line) ||
    wordCount(line) >= 10 ||
    (wordCount(line) >= 3 && /[.!?]$/.test(line) && !COMPANY_END_RE.test(line))
  );
}

/**
 * Rejoins a sentence a PDF wrapped: a line that starts in lower case continues a long line that
 * didn't end. So does a line with one date that sits between a long bullet and the next, such as
 * "Europe, May 2021", which would otherwise read as a new job.
 */
function unwrap(text: string): string {
  const all = text.split("\n").map((value) => value.trim());
  const lines: string[] = [];
  for (const [index, line] of all.entries()) {
    const previous = lines.at(-1) ?? "";
    const unfinished = !/[.!?:]$/.test(previous);
    const next = all.slice(index + 1).find(Boolean);
    const continues =
      (unfinished &&
        STARTS_LOWER_RE.test(line) &&
        wordCount(previous) >= 6 &&
        !extractUrls(line).length) ||
      (unfinished &&
        isBulletLine(previous) &&
        wordCount(previous) >= 8 &&
        endsWithDate(line) &&
        !findRange(line) &&
        (!next || isBulletLine(next)));
    if (continues) lines[lines.length - 1] = `${previous} ${line}`;
    else lines.push(line);
  }
  return lines.join("\n");
}

/** Puts a paragraph's lines back together. A new paragraph starts a new line. */
function joinLines(lines: readonly string[]): string {
  return lines.reduce((text, line) => {
    if (!text) return line;
    const previous = text.slice(text.lastIndexOf("\n") + 1);
    const wraps =
      !/[.!?:]$/.test(previous) && (STARTS_LOWER_RE.test(line) || wordCount(previous) >= 8);
    return `${text}${wraps ? " " : "\n"}${line}`;
  }, "");
}

function cleanLocationFragment(fragment: string): string {
  return fragment
    .replace(/^[\s,;:|•·-]+|[\s,;:|•·-]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeCountryCode(value: string, allowTwoLetterCode = false): string {
  const key = value.replace(/[^a-z]/gi, "").toLowerCase();

  if (!key) {
    return "";
  }

  if (COUNTRY_CODE_ALIASES[key]) {
    return COUNTRY_CODE_ALIASES[key];
  }

  if (allowTwoLetterCode && /^[a-z]{2}$/i.test(value.trim())) {
    return value.trim().toUpperCase();
  }

  return "";
}

function parseLocationFragment(fragment: string): ResumeLocation | null {
  const cleaned = cleanLocationFragment(fragment);

  if (
    !cleaned?.includes(",") ||
    EMAIL_RE.test(cleaned) ||
    PHONE_RE.test(cleaned) ||
    URL_RE.test(cleaned) ||
    /\d/.test(cleaned) ||
    cleaned.length > 60 ||
    /[.!?]$/.test(cleaned) ||
    /^[a-z]/.test(cleaned) ||
    LOCATION_REJECT_RE.test(cleaned)
  ) {
    return null;
  }

  const parts = cleaned
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);

  if (parts.length < 2 || parts.length > 3) {
    return null;
  }

  const city = parts[0] ?? "";
  const location: ResumeLocation = { city };

  if (parts.length === 2) {
    const second = parts[1] ?? "";
    const countryCode = normalizeCountryCode(second);

    if (countryCode) {
      location.countryCode = countryCode;
    } else {
      location.region = second;
    }

    return city && (location.region || location.countryCode) ? location : null;
  }

  const region = parts[1] ?? "";
  const countryCode = normalizeCountryCode(parts[2] ?? "", true);

  if (!region && !countryCode) {
    return null;
  }

  if (region) {
    location.region = region;
  }

  if (countryCode) {
    location.countryCode = countryCode;
  }

  return location;
}

function isLocationLine(line: string): boolean {
  const fragments = line
    .split(LOCATION_SPLIT_RE)
    .map((fragment) => fragment.trim())
    .filter(Boolean);

  if (fragments.length === 0) {
    return false;
  }

  return fragments.every((fragment) => Boolean(parseLocationFragment(fragment)));
}

function normalizeEducationScore(value: string): string {
  return value
    .replace(/\s*\/\s*/g, "/")
    .replace(/\s+/g, " ")
    .trim();
}

function findEducationScore(line: string): string {
  for (const pattern of EDUCATION_SCORE_PATTERNS) {
    const match = line.match(pattern);
    if (match?.[1]) {
      return normalizeEducationScore(match[1]);
    }
  }

  return "";
}

function stripEducationScore(text: string): string {
  return EDUCATION_SCORE_PATTERNS.reduce((current, pattern) => {
    const match = pattern.exec(current);
    if (!match) return current;
    // Only the separators beside the score go with it, not the dash of a date range.
    const before = current.slice(0, match.index).replace(/[\s|,;·–—-]+$/, "");
    const after = current.slice(match.index + match[0].length).replace(/^[\s|,;·–—-]+/, "");
    return `${before} ${after}`
      .replace(/\(\s*\)/g, "")
      .replace(/\s{2,}/g, " ")
      .trim();
  }, text);
}

function cleanListValue(value: string): string {
  return value.replace(BULLET_RE, "").replace(/\s+/g, " ").trim();
}

function isLikelyEntryTitle(line: string): boolean {
  const cleaned = cleanListValue(takeDates(line)?.rest ?? line);
  return (
    Boolean(cleaned) &&
    !isBulletLine(line) &&
    !urlsOnly(line) &&
    !isProse(line) &&
    !LABELLED_RE.test(line) &&
    !findEducationScore(line) &&
    cleaned.length <= 120 &&
    !/[.!?]$/.test(cleaned)
  );
}

function splitEntryBlocks(text: string): string[][] {
  const rawLines = text.split("\n").map((line) => line.trim());
  const blocks: string[][] = [];
  let current: string[] = [];

  const flush = () => {
    if (current.length) blocks.push(current);
    current = [];
  };

  /** Whether the heading lines that begin at `index` name a date. */
  const datedHeading = (index: number) => {
    for (const line of rawLines.slice(index)) {
      if (isBulletLine(line)) return false;
      if (isDateLine(line)) return true;
      if (!isLikelyEntryTitle(line)) return false;
    }
    return false;
  };

  // Where the dates sit above every title, a line of dates is what starts an entry.
  const isDateOnly = (line: string) => takeDates(line)?.rest === "";
  const filled = rawLines.filter(Boolean);
  const datesLead =
    isDateOnly(filled[0] ?? "") &&
    filled.every((line, index) => !isDateOnly(line) || isLikelyEntryTitle(filled[index + 1] ?? ""));

  const shouldStartNewBlock = (line: string, nextLine: string, index: number) => {
    if (datesLead) return current.length > 0 && isDateOnly(line);

    if (!current.length || !isLikelyEntryTitle(line)) {
      return false;
    }

    // Under a date on top go its names, on one line or two.
    const [top = "", name = ""] = current;
    if (isDateOnly(top) && current.length < 3 && !/[,|]|\s(at|[-–—])\s/.test(name)) {
      return false;
    }

    // Where a job was, under its title and dates.
    if (isLocationLine(line) && !current.some(isBulletLine)) {
      return false;
    }

    const hasBody = current.some((entryLine) => isBulletLine(entryLine) || isProse(entryLine));
    const hasDate = current.some((entryLine) => isDateLine(entryLine) || urlsOnly(entryLine));

    if (!hasBody && !hasDate && current.length < 3) {
      return false;
    }

    if (hasBody) {
      return true;
    }

    // After a dated entry, a new one brings dates of its own. Other short lines belong to it.
    return hasDate ? datedHeading(index) : isLikelyEntryTitle(nextLine);
  };

  /** Whether a blank line after the current block can be followed by a new one. */
  const looksWhole = () =>
    current.length > 1 || current.some((line) => isDateLine(line) || /[,|]|\s[-–—]\s/.test(line));

  for (let index = 0; index < rawLines.length; index++) {
    const line = rawLines[index] ?? "";
    const nextLine = rawLines.slice(index + 1).find(Boolean) ?? "";

    if (!line) {
      // A gap before a bullet or a paragraph is spacing inside one entry.
      if (!datesLead && isLikelyEntryTitle(nextLine) && looksWhole()) flush();
      continue;
    }

    if (shouldStartNewBlock(line, nextLine, index)) {
      flush();
    }

    current.push(line);
  }

  flush();
  return blocks;
}

/** One entry's lines, sorted by what they are. Every line ends up in exactly one place. */
interface Entry {
  /** The short lines that name it, with its dates taken out. */
  headings: string[];
  /** Paragraphs, and anything else that is neither a name nor a bullet. */
  notes: string[];
  bullets: string[];
  urls: string[];
  startDate: string;
  endDate: string;
  /** Which heading shared its line with the dates. */
  datedAt?: number;
}

function readEntry(lines: readonly string[]): Entry {
  const entry: Entry = {
    headings: [],
    notes: [],
    bullets: [],
    urls: [],
    startDate: "",
    endDate: "",
  };
  let open: "bullet" | "note" | null = null;

  for (const line of lines) {
    if (isBulletLine(line)) {
      entry.bullets.push(cleanListValue(line));
      open = "bullet";
      continue;
    }

    const urls = urlsOnly(line);
    if (urls) {
      entry.urls.push(...urls);
      open = null;
      continue;
    }

    const dated = isDatedHeading(line);
    if (open === "bullet" && !dated && !isLikelyEntryTitle(line) && !LABELLED_RE.test(line)) {
      entry.bullets[entry.bullets.length - 1] += ` ${line}`;
      continue;
    }

    // The end of a paragraph, such as "teams." after a line that stops mid-sentence.
    const tail = open === "note" && /[.!?]$/.test(line) && !/[.!?]$/.test(entry.notes.at(-1) ?? "");
    if (!dated && (isProse(line) || LABELLED_RE.test(line) || tail)) {
      entry.notes.push(line);
      open = "note";
      continue;
    }

    open = null;
    const dates = entry.startDate ? null : takeDates(line);
    if (dates) {
      entry.startDate = dates.startDate;
      entry.endDate = dates.endDate;
    }
    const heading = dates ? dates.rest : line;
    if (dates && heading) entry.datedAt = entry.headings.length;
    if (heading) entry.headings.push(heading);
  }

  return entry;
}

const readEntries = (text: string) => splitEntryBlocks(text).map(readEntry);

/** A single date, or a range kept as text where a field holds only one date. */
const oneDate = ({ startDate, endDate }: Pick<Entry, "startDate" | "endDate">) =>
  endDate ? `${startDate} – ${endDate}` : startDate;

/**
 * Names a role from its heading lines: a company line then a role line, or "Role — Company" on
 * one. `rest` is what neither name takes.
 */
function readRole({ headings, datedAt }: Entry) {
  const [first = "", ...others] = headings;

  // "Company | Place" over "Role | dates" is read by where each stands, whatever the place is.
  // A "City, UK" or "City, MA" on the second line is the place instead.
  const [company = "", place, ...more] = first.split(/\s+\|\s+/);
  const [second = ""] = others[0]?.split(/\s+\|\s+/) ?? [];
  const placed = isLocationLine(second) && /, [A-Z]{2,3}$/.test(second);
  if (datedAt === 1 && place && !more.length && !placed) {
    const [position = "", ...rest] = others;
    return { name: company, position, location: place, rest };
  }

  const oneLine = others.length === 0;
  const split = first.split(oneLine ? /\s+[—–|-]\s+/ : /\s+[—–|]\s+/);
  const combined = split.length > 1 && !isLocationLine(split[1] ?? "");
  const parts = combined
    ? [...split, ...others]
    : headings.flatMap((line) => line.split(/\s+\|\s+/));

  // Where the job was: beside the company on the first line, or else the last place named. It is
  // never the first part, and two parts alone on two lines are the two names.
  const after = combined ? 2 : oneLine || parts.length > 2 ? 1 : parts.length;
  const isPlace = (part: string, index: number) => index >= after && isLocationLine(part);
  const beside = combined ? -1 : parts.slice(0, first.split(/\s+\|\s+/).length).findIndex(isPlace);
  const at = beside < 0 ? parts.findLastIndex(isPlace) : beside;
  const location = at < 0 ? "" : (parts.splice(at, 1)[0] ?? "");

  const [one = "", two = "", ...rest] = parts;
  return combined
    ? { position: one, name: two, location, rest }
    : { name: one, position: two, location, rest };
}

function splitPrimaryAndSecondary(line: string): { primary: string; secondary: string } {
  const cleaned = cleanListValue(line);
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
  const { primary, secondary } = splitPrimaryAndSecondary(first);
  const by = secondary || (headings.shift() ?? "");
  const summary = [...headings, ...entry.notes, ...entry.bullets].join(" ");

  return { title: primary, by, summary, date: oneDate(entry) };
}

// ─── Section parsers ───────────────────────────────────────────────────────

const HEADER_SPLIT_RE = /\s*[|•·]\s*/;
const CONTACT_LABEL_RE =
  /^(?:e-?mail|phone(?: number)?|mobile(?: number)?|tel|cell|contact|whatsapp|linkedin|github|website|portfolio|address|location|web)?$/i;
/** A number alone, whether or not it reads as the phone number. */
const NUMBER_RE = /^\+?\(?\+?\d[\d\s().-]{5,}\d$/;
const BARE_URL_RE =
  /^(?:[a-z]+\s*:\s*)?((?:[a-z0-9-]+\.)+(?:com|dev|io|net|org|me|co|app|design|page|site|xyz|in|uk|de)(?:\/\S*)?)$/i;

const trimPunctuation = (text: string) =>
  text.replace(/^[^\p{L}\p{N}(]+|[^\p{L}\p{N}.!?):]+$/gu, "");

/** Words that only say which contact stands beside them: "T:", "Phone number:", "(mobile)". */
const isContactLabel = (text: string) =>
  CONTACT_LABEL_RE.test(text) ||
  /^(?:\p{L}|\((?:mobile|cell|home|work|office|whatsapp)\))$/iu.test(text) ||
  (text.endsWith(":") && wordCount(text) <= 3);

/**
 * The lines above the first section: name, headline and contact details. Whatever is none of
 * those, such as an opening paragraph without a heading, is returned as `rest`.
 */
function parseHeader(text: string): { basics: ResumeBasics; rest: string[] } {
  const lines = text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const remaining = lines.join(" ");
  const email = extractEmail(remaining);
  // A line at a time, or a number runs on into the house number under it.
  let phone = lines.map(extractPhone).find(Boolean) ?? "";
  const urls = extractUrls(remaining);
  // Second numbers and addresses, which have no field of their own.
  const spare: string[] = [];
  let location: ResumeLocation | null = null;

  /** What is left of a fragment once its contact details are taken out. */
  const words = (fragment: string): string[] => {
    // An address without "https://" or "www." that the search above didn't see.
    const site = extractUrls(fragment).length ? "" : BARE_URL_RE.exec(fragment)?.[1];
    if (site) {
      urls.push(site);
      return [];
    }

    const found = location ? null : parseLocationFragment(fragment);
    if (found) {
      location = found;
      return [];
    }

    const unlinked = fragment.split(new RegExp(URL_RE.source, "i"));
    const around = unlinked
      .flatMap((piece) => piece.split(new RegExp(EMAIL_RE.source, "i")))
      .flatMap((piece) => piece.split(new RegExp(PHONE_RE.source, "i")));

    if (around.length > 1) {
      for (const pattern of [EMAIL_RE, PHONE_RE]) {
        const found = unlinked.flatMap((piece) => piece.match(new RegExp(pattern, "gi")) ?? []);
        spare.push(...found.filter((detail) => detail !== email && detail !== phone));
      }
      const kept = around.map(trimPunctuation).filter((piece) => !isContactLabel(piece));
      return kept.length ? [kept.join(" ")] : [];
    }

    const bare = fragment
      .replace(/^[A-Za-z][A-Za-z ]{0,14}:\s*/, "")
      .replace(/\s*\((?:mobile|cell|home|work|office|whatsapp)\)$/i, "");
    if (NUMBER_RE.test(bare)) {
      if (phone) spare.push(bare);
      else phone = bare;
      return [];
    }
    return CONTACT_LABEL_RE.test(trimPunctuation(fragment).replace(/:$/, "")) ? [] : [fragment];
  };

  const groups = lines
    .map((line) => line.split(HEADER_SPLIT_RE).flatMap(words))
    .filter((group) => group.length > 0);

  // The name is the first line with words on it, unless one is set in capitals.
  const capitals = groups.findIndex(
    ([first = ""]) => !/[a-z]/.test(first) && first.replace(/[^A-Za-z]/g, "").length >= 6
  );
  const at = Math.max(capitals, 0);
  const [name = "", ...beside] = groups.splice(at, 1)[0] ?? [];

  // The headline sits beside the name, or on the next line. What starts with a house number, as
  // a street does, never is one. "3D Artist" starts with none.
  const isNumbered = (fragment: string) => /^\d+(?:[\s,]|[A-C]\b)/i.test(fragment);
  const isShort = (line: string) => !isProse(line) && line.length <= 80;
  let label = beside.filter((fragment) => !isNumbered(fragment)).join(" | ");
  groups.splice(at, 0, beside.filter(isNumbered));
  if (!label) {
    const next = groups
      .slice(at)
      .find((group) => !group.every((fragment) => isNumbered(fragment) && isShort(fragment)));
    const candidates = next?.filter((fragment) => !isNumbered(fragment)) ?? [];
    if (next && candidates.every(isShort)) {
      label = candidates.join(" | ");
      groups[groups.indexOf(next)] = next.filter(isNumbered);
    }
  }

  const profiles = urls
    .map(
      (url, index) =>
        parseProfile(url) ??
        // The first address is the website; any further one is listed with the links.
        (index ? { id: "", network: "", username: "", url: normalizeProfileUrl(url) } : null)
    )
    .filter((profile): profile is ResumeProfile => Boolean(profile));

  return {
    basics: {
      name,
      label,
      email,
      phone,
      url: urls[0] ?? "",
      location: location ?? {},
      profiles,
    },
    rest: [...groups.filter((group) => group.length).map((group) => group.join(" | ")), ...spare],
  };
}

function parseWork(text: string): ResumeWork[] {
  return readEntries(text).map((entry) => {
    const { name, position, location, rest } = readRole(entry);
    const [url = "", ...urls] = entry.urls;

    return {
      id: crypto.randomUUID(),
      name,
      position,
      location,
      url,
      startDate: entry.startDate,
      endDate: entry.endDate,
      summary: joinLines([...rest, ...entry.notes, ...urls]),
      highlights: toHighlights(entry.bullets),
    };
  });
}

function parseVolunteer(text: string): ResumeVolunteer[] {
  return readEntries(text).map((entry) => {
    const { name, position, location, rest } = readRole(entry);
    const [url = "", ...urls] = entry.urls;

    return {
      id: crypto.randomUUID(),
      organization: name,
      position,
      url,
      startDate: entry.startDate,
      endDate: entry.endDate,
      summary: joinLines([location, ...rest, ...entry.notes, ...urls].filter(Boolean)),
      highlights: toHighlights(entry.bullets),
    };
  });
}

function parseEducation(text: string): ResumeEducation[] {
  // In some layouts a bullet names the degree and the school follows it.
  const bulletTitles = isBulletLine(text);
  const blocks = bulletTitles
    ? text
        .split(/\n(?=\s*[•\-*]\s)/)
        .map((block) => block.split("\n").map((line) => line.trim()))
        .map(([title = "", ...lines]) => [cleanListValue(title), ...lines.filter(Boolean)])
    : splitEntryBlocks(text);

  return blocks.map((lines) => {
    const scored = lines.findIndex((line) => findEducationScore(line));
    const entry = readEntry(
      lines
        .map((line, index) => (index === scored ? stripEducationScore(line) : line))
        .filter(Boolean)
    );
    const [first = "", second = "", ...rest] = entry.headings;

    return {
      id: crypto.randomUUID(),
      institution: bulletTitles ? second : first,
      studyType: bulletTitles ? first : second,
      // Education has no field for running text, so it follows the subject, where it prints.
      area: [...rest, ...entry.notes, ...entry.bullets, ...entry.urls.slice(1)].join("; "),
      url: entry.urls[0] ?? "",
      startDate: entry.startDate,
      endDate: entry.endDate,
      score: scored < 0 ? "" : findEducationScore(lines[scored] ?? ""),
    };
  });
}

function parseAwards(text: string): ResumeAward[] {
  return readEntries(text).map((entry) => {
    const { title, by, summary, date } = readCredit(entry);

    return {
      id: crypto.randomUUID(),
      title,
      awarder: by,
      date,
      summary: [summary, ...entry.urls].filter(Boolean).join(" "),
    };
  });
}

/** A "Label: a, b" line is a group with its skills; any other word or phrase stands alone. */
function parseSkills(text: string): ResumeSkill[] {
  const seen = new Set<string>();
  const split = (value: string) =>
    value
      .split(/[|,;•](?![^()]*\))|\s\/\s/)
      .map((part) =>
        cleanListValue(part)
          .replace(/[.:;,]+$/, "")
          .trim()
      )
      .filter(Boolean);
  const skill = (name: string, keywords: string[] = []) => ({
    id: crypto.randomUUID(),
    name,
    keywords,
  });

  return text.split("\n").flatMap((line) => {
    const [, label, list] = /^([^:]{1,40}):\s+(.+)$/.exec(cleanListValue(line)) ?? [];
    if (label && list) return [skill(label.trim(), split(list))];

    return split(line)
      .filter((name) => {
        const key = name.toLowerCase();
        return seen.has(key) ? false : Boolean(seen.add(key));
      })
      .map((name) => skill(name));
  });
}

function parseLanguages(text: string): ResumeLanguage[] {
  const entries: ResumeLanguage[] = [];

  for (const value of text
    .split("\n")
    .flatMap((line) => line.split(/[|,;•]+(?![^()]*\))/))
    .map((line) => cleanListValue(line))
    .filter(Boolean)) {
    const match = value.match(/^(.+?)\s*(?:[-–—:]\s*(.+)|\(([^)]+)\))$/);
    const language = (match?.[1] ?? value).trim();
    const fluency = (match?.[2] ?? match?.[3] ?? "").trim();

    if (!language) continue;
    entries.push({
      id: crypto.randomUUID(),
      language,
      fluency: fluency || undefined,
    });
  }

  return entries;
}

function parseInterests(text: string): ResumeInterest[] {
  return parseSkills(text);
}

const hasContact = (line: string) => EMAIL_RE.test(line) || PHONE_RE.test(line);

/**
 * Each referee's lines. A new one starts with a name: after a gap, or after the contact details
 * that end the one before. An address or a number never names anyone.
 */
function splitReferences(text: string): string[][] {
  const blocks: string[][] = [];
  let gap = false;

  for (const line of text.split("\n").map(cleanListValue)) {
    if (!line) {
      gap = true;
      continue;
    }

    const current = blocks.at(-1);
    const [name = ""] = line.split(/\s*[|,]\s*/);
    const isName = /^\p{Lu}[^@\d:]*$/u.test(name) && wordCount(name) <= 4 && !urlsOnly(line);
    if (!current || (isName && isLikelyEntryTitle(name) && (gap || current.some(hasContact)))) {
      blocks.push([line]);
    } else {
      current.push(line);
    }
    gap = false;
  }

  return blocks;
}

function parseReferences(text: string): ResumeReference[] {
  return splitReferences(text).flatMap(([firstLine = "", ...lines]) => {
    const { primary, secondary } = splitPrimaryAndSecondary(firstLine);
    const reference = [secondary, ...lines].filter(Boolean).join(" ").trim();

    return [
      {
        id: crypto.randomUUID(),
        name: primary,
        reference: reference || undefined,
      },
    ];
  });
}

function parsePublications(text: string): ResumePublication[] {
  return readEntries(text).map((entry) => {
    const { title, by, summary, date } = readCredit(entry);
    const [url = "", ...urls] = entry.urls;

    return {
      id: crypto.randomUUID(),
      name: title,
      publisher: by,
      releaseDate: date,
      url,
      summary: [summary, ...urls].filter(Boolean).join(" "),
    };
  });
}

function parseProjects(text: string): ResumeProject[] {
  return readEntries(text).map((entry) => {
    const [name = "", ...headings] = entry.headings;
    const [url = extractUrl(entry.headings.join(" ")), ...urls] = entry.urls;

    return {
      id: crypto.randomUUID(),
      name,
      description: joinLines([...headings, ...entry.notes, ...urls]),
      highlights: toHighlights(entry.bullets),
      url,
      startDate: entry.startDate,
      endDate: entry.endDate,
    };
  });
}

function parseCertificates(text: string): ResumeCertificate[] {
  const entries: ResumeCertificate[] = [];
  const lines = text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

  for (const line of lines) {
    const [url] = urlsOnly(line) ?? [];
    const last = entries.at(-1);
    if (url && last && !last.url) {
      last.url = url;
      continue;
    }

    const dates = takeDates(line);
    const { primary, secondary } = splitPrimaryAndSecondary(dates?.rest ?? line);
    entries.push({
      id: crypto.randomUUID(),
      name: primary,
      issuer: secondary.replace(/^issued by\s+/i, ""),
      date: dates ? oneDate(dates) : "",
    });
  }

  return entries;
}

// ─── Confidence score ──────────────────────────────────────────────────────

function calcConfidence(resume: ResumeSchema): number {
  let score = 0;
  if (resume.basics.name) score += 15;
  if (resume.basics.email) score += 12;
  if (resume.basics.phone) score += 8;
  if ((resume.work?.length ?? 0) > 0) score += 15;
  if ((resume.education?.length ?? 0) > 0) score += 10;
  if ((resume.skills?.length ?? 0) > 0) score += 10;
  if (resume.basics.summary) score += 10;
  if ((resume.projects?.length ?? 0) > 0) score += 5;
  if ((resume.certificates?.length ?? 0) > 0) score += 4;
  if ((resume.languages?.length ?? 0) > 0) score += 3;
  if ((resume.interests?.length ?? 0) > 0) score += 2;
  if ((resume.references?.length ?? 0) > 0) score += 2;
  if ((resume.volunteer?.length ?? 0) > 0) score += 2;
  if ((resume.awards?.length ?? 0) > 0) score += 1;
  if ((resume.publications?.length ?? 0) > 0) score += 1;
  return Math.min(score, 100);
}

// ─── Main entry point ──────────────────────────────────────────────────────

export async function parseResume(rawText: string): Promise<ParseResult> {
  const normalized = normalize(rawText);
  const rawSections = splitIntoSections(normalized);
  for (const [section, content] of Object.entries(rawSections)) {
    rawSections[section] = unwrap(content);
  }

  const data: ResumeSchema = JSON.parse(JSON.stringify(EMPTY_RESUME));

  // Basics from header
  let opening: string[] = [];
  if (rawSections.header) {
    const header = parseHeader(rawSections.header);
    data.basics = header.basics;
    opening = header.rest;
  }

  // Summary
  const summary = [joinLines(opening), rawSections.summary?.trim()].filter(Boolean).join("\n");
  if (summary) data.basics.summary = summary;

  // Work
  if (rawSections.work) {
    data.work = parseWork(rawSections.work);
  }

  // Volunteer
  if (rawSections.volunteer) {
    data.volunteer = parseVolunteer(rawSections.volunteer);
  }

  // Education
  if (rawSections.education) {
    data.education = parseEducation(rawSections.education);
  }

  // Awards
  if (rawSections.awards) {
    data.awards = parseAwards(rawSections.awards);
  }

  // Publications
  if (rawSections.publications) {
    data.publications = parsePublications(rawSections.publications);
  }

  // Skills
  if (rawSections.skills) {
    data.skills = parseSkills(rawSections.skills);
  }

  // Languages
  if (rawSections.languages) {
    data.languages = parseLanguages(rawSections.languages);
  }

  // Interests
  if (rawSections.interests) {
    data.interests = parseInterests(rawSections.interests);
  }

  // References
  if (rawSections.references) {
    data.references = parseReferences(rawSections.references);
  }

  // Projects
  if (rawSections.projects) {
    data.projects = parseProjects(rawSections.projects);
  }

  // Certificates
  if (rawSections.certificates) {
    data.certificates = parseCertificates(rawSections.certificates);
  }

  const confidence = calcConfidence(data);

  return { data, confidence, rawSections };
}
