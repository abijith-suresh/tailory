// New facts in what an agent wrote: a number, a date, an employer, a skill or a name that the
// profile didn't hold. It compares text and nothing else, and would rather miss one than cry wolf:
// a warning that is often wrong teaches people to skip it.

import { formatDateRange, type ResumeSchema } from "@tailory/core";

/** What kind of text a field holds, and so what in it can be a fact. */
export type FactKind = "prose" | "name" | "list" | "date";

/** The fields of an entry that state facts. Others say what they changed in before and after. */
const FIELDS: Record<string, Record<string, FactKind>> = {
  work: { name: "name", description: "prose", summary: "prose" },
  volunteer: { organization: "name", summary: "prose" },
  education: {
    institution: "name",
    studyType: "name",
    area: "name",
    score: "prose",
    courses: "list",
  },
  awards: { title: "name", awarder: "name", summary: "prose" },
  certificates: { name: "name", issuer: "name" },
  publications: { name: "name", publisher: "name", summary: "prose" },
  skills: { keywords: "list" },
  languages: { language: "name" },
  projects: { name: "name", entity: "name", description: "prose", keywords: "list" },
  references: { name: "name", reference: "prose" },
};

export const factKind = (section: string, field: string): FactKind | null => {
  if (/date$/i.test(field)) return "date";
  if (section === "basics") return field === "label" || field === "summary" ? "prose" : null;
  return FIELDS[section]?.[field] ?? null;
};

// ── Words ────────────────────────────────────────────────────────────────────────────────────

/** Capitalised for other reasons than being a name, or too common to be news. */
const COMMON = new Set(
  (
    "i ui ux api pdf url it hr qa ceo cto present " +
    "january february march april may june july august september october november december " +
    "jan feb mar apr jun jul aug sep sept oct nov dec " +
    "monday tuesday wednesday thursday friday saturday sunday"
  ).split(" ")
);
/** Parts of a name that say nothing alone. */
const FILLER = new Set(
  "js a an and at by de for in of on or the to with co company corp gmbh inc ltd llc plc".split(" ")
);

const plain = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/['’]s\b/g, "")
    .replace(/['’]/g, "");

/** A word without what its forms differ in: "systems" is "system". */
const stem = (word: string) => (word.length > 3 ? word.replace(/(?<!s)s$/, "") : word);

/** The words a text is compared by. "C++" and "C#" are words, "design-system" is two. */
const wordsOf = (text: string) =>
  (plain(text).match(/[\p{L}\p{N}]+[+#]*/gu) ?? []).map(stem).filter((word) => !FILLER.has(word));

// ── Numbers ──────────────────────────────────────────────────────────────────────────────────

const SPELLED: Record<string, number> = Object.fromEntries(
  (
    "three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen " +
    "seventeen eighteen nineteen twenty"
  )
    .split(" ")
    .map((word, at) => [word, at + 3])
);
Object.assign(SPELLED, {
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
  hundred: 100,
});

const SCALE: Record<string, number> = {
  k: 1e3,
  thousand: 1e3,
  m: 1e6,
  mn: 1e6,
  million: 1e6,
  b: 1e9,
  bn: 1e9,
  billion: 1e9,
};

const NUMBER = new RegExp(
  [
    "(?<![\\p{L}\\p{N}.,/])(?<money>[$€£¥₹]\\s?)?",
    "(?<digits>\\d+(?:[.,]\\d+)*)",
    "(?:\\s?(?<scale>thousand|million|billion|mn|bn|[kmb])(?![\\p{L}\\p{N}]))?",
    "(?<plus>\\+)?",
    "(?:\\s?(?<unit>%|percent(?:age)?(?!\\p{L})|pct(?!\\p{L})|(?:eur|usd|gbp|euros?|dollars?|pounds?)(?!\\p{L})|[x×](?!\\p{L})))?",
    // Part of a name or an ordinal: "3D", "2nd", "24/7".
    "(?![\\p{N}/]|(?:st|nd|rd|th|d)(?!\\p{L})|-?D(?!\\p{L}))",
    "|(?<![\\p{L}])(?<spelled>" +
      Object.keys(SPELLED).join("|") +
      ")(?!\\p{L})(?<share>\\s?percent)?",
  ].join(""),
  "giu"
);

/** "2,400" and "2.400" are 2400; "2.4" and "2,4" are 2.4. */
const amount = (digits: string) => {
  const whole = /^\d{1,3}([.,]\d{3})+$/.test(digits) ? digits.replace(/[.,]/g, "") : digits;
  return Number(whole.replace(",", "."));
};

type Figure = { key: string; text: string; end: number; bare: boolean };

/** The numbers in a text, by value and what they count: 6% isn't 6. */
const figuresOf = (text: string): Figure[] =>
  [...text.matchAll(NUMBER)].map((match) => {
    const { money, digits, scale, unit, spelled, share } = match.groups ?? {};
    const value = spelled
      ? (SPELLED[spelled.toLowerCase()] ?? 0)
      : amount(digits ?? "") * (SCALE[scale?.toLowerCase() ?? ""] ?? 1);
    const kind =
      share || /^(?:%|p)/i.test(unit?.replace(/^pounds?$/i, "£") ?? "")
        ? "%"
        : /^[x×]$/i.test(unit ?? "")
          ? "x"
          : money || unit
            ? "money"
            : "";
    return {
      key: `${value}${kind}`,
      text: match[0].trim(),
      end: match.index + match[0].length,
      bare: kind === "",
    };
  });

const isYear = (text: string) => /^(?:19|20)\d\d$/.test(text);

/** The words that a number can be told without: "12 to" says no more than "12". */
const NOT_COUNTED = /^(?:to|and|or|of|in|on|at|by|for|per|with|from|as|the|a)$/i;

/** A number as it is told: with what it counts, where the next word says so. */
const figureText = (text: string, { text: own, end, bare }: Figure) => {
  if (!bare || isYear(own)) return own;
  const next = /^[\s-]+(\p{Ll}[\p{L}]*)/u.exec(text.slice(end))?.[1];
  return next && !NOT_COUNTED.test(next) ? `${own} ${next}` : own;
};

// ── Names in a sentence ──────────────────────────────────────────────────────────────────────

type Token = { text: string; starts: boolean; end: number };

/** The words of a text as written, and whether each starts a sentence. */
const tokensOf = (text: string): Token[] =>
  [...text.matchAll(/[\p{L}\p{N}][\p{L}\p{N}.+#&'’]*/gu)].map((match) => {
    const word = match[0].replace(/[.'’&]+$/, "");
    return {
      text: word,
      starts: /(?:^|[.!?:;•\n]|["“”(])\s*["“(]*$/.test(text.slice(0, match.index)),
      end: match.index + word.length,
    };
  });

/** "AWS", "GraphQL" and "K8s" are names wherever they are. */
const isOdd = (word: string) => /^\p{L}.*\p{Lu}|^\p{Lu}\p{N}/u.test(word);
const isCapital = (word: string) => /^\p{Lu}/u.test(word);

const LONG = 4;
/** Over this share of capitals, they mean something else: German nouns, or a title's words. */
const CAPITALS = 0.35;
const ENOUGH = 8;

// ── What the profile held ────────────────────────────────────────────────────────────────────

export type Known = {
  has: (text: string) => boolean;
  figures: ReadonlySet<string>;
  dates: readonly string[];
  /** A capital in a sentence says it is a name. */
  capitals: boolean;
};

const textsIn = (value: unknown): string[] => {
  if (typeof value === "string") return [value];
  if (typeof value !== "object" || value === null) return [];
  return Object.entries(value).flatMap(([key, inner]) => (key === "id" ? [] : textsIn(inner)));
};

/** What a profile holds, and what else was known: the wording before, or the job itself. */
export const knownFrom = (
  profile: Partial<ResumeSchema>,
  more: readonly (string | null | undefined)[] = []
): Known => {
  const { sectionOrder: _, ...said } = profile;
  const texts = [...textsIn(said), ...more.flatMap((text) => text ?? [])];
  const words = new Set(texts.flatMap(wordsOf));
  const inside = texts
    .flatMap(tokensOf)
    .filter(({ text, starts }) => !starts && text.length >= LONG && /^\p{L}/u.test(text));
  const capital = inside.filter(({ text }) => isCapital(text)).length;
  return {
    has: (text) => wordsOf(text).every((word) => words.has(word) || COMMON.has(word)),
    figures: new Set(texts.flatMap(figuresOf).map(({ key }) => key)),
    // Stored as "2022-03", which reads as two numbers above.
    dates: texts.filter((text) => /^\d{4}(-\d\d){0,2}$/.test(text)),
    capitals: inside.length < ENOUGH || capital / inside.length < CAPITALS,
  };
};

// ── What is new ──────────────────────────────────────────────────────────────────────────────

const newFigures = (text: string, known: Known) =>
  figuresOf(text)
    // One or two of something is hardly ever the point.
    .filter(({ key }) => !known.figures.has(key) && !/^[012]$/.test(key))
    .filter(({ text: own }) => !(isYear(own) && known.dates.some((date) => date.startsWith(own))))
    .map((figure) => figureText(text, figure));

/** Names a sentence has that the profile hasn't, whole: "Globex Payments". */
const newNames = (text: string, known: Known) => {
  const names: string[] = [];
  let run: Token[] = [];
  const close = () => {
    if (run.some((token) => !known.has(token.text))) {
      names.push(run.map((token) => token.text).join(" "));
    }
    run = [];
  };
  for (const token of tokensOf(text)) {
    const named = isOdd(token.text) || (known.capitals && !token.starts && isCapital(token.text));
    const last = run.at(-1);
    if (last && !(named && /^\s+$/.test(text.slice(last.end, token.end - token.text.length)))) {
      close();
    }
    if (named) run.push(token);
  }
  close();
  return names;
};

const newDates = (date: string, known: Known) =>
  date && !known.dates.some((other) => other.startsWith(date))
    ? [formatDateRange(date) ?? date]
    : [];

/** The facts in `value` that weren't known, as they are written, each once. */
export const newFacts = (kind: FactKind, value: unknown, known: Known): string[] => {
  const texts = textsIn(value)
    .map((text) => text.trim())
    .filter(Boolean);
  const found = texts.flatMap((text) => {
    if (kind === "date") return newDates(text, known);
    if (kind === "prose") return [...newFigures(text, known), ...newNames(text, known)];
    return known.has(text) ? [] : [text];
  });
  return [...new Set(found)];
};
