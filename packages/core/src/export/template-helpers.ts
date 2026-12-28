import type { Content, Margins } from "pdfmake/interfaces";
import { CONTACT_KEYS, contactProfileKey } from "../applications/items.ts";
import { countryName, isCountry } from "../resume/countries.ts";
import type { PdfMargin } from "../resume/design.ts";
import type { ResumeLink } from "../templates/render-model.ts";
import type {
  ResumeBasics,
  ResumeInterest,
  ResumeLanguage,
  ResumeLocation,
  ResumeSchema,
  ResumeSkill,
} from "../types/resume.ts";

const A4_PAGE_WIDTH = 595.28;
/** Between items on one line. The space before the bar doesn't break, so no line starts with it. */
export const SEPARATOR = "\u00a0| ";

function getMarginValues(margin: Margins): [number, number, number, number] {
  if (typeof margin === "number") {
    return [margin, margin, margin, margin];
  }

  if (margin.length === 2) {
    return [margin[0], margin[1], margin[0], margin[1]];
  }

  return [margin[0], margin[1], margin[2], margin[3]];
}

export function joinDefined(
  parts: Array<string | undefined | null>,
  separator = " | "
): string | undefined {
  const values = parts.map((part) => part?.trim()).filter(Boolean) as string[];
  return values.length > 0 ? values.join(separator) : undefined;
}

export function formatDisplayUrl(url?: string): string | undefined {
  const trimmed = url?.trim();
  if (!trimmed) return undefined;

  const formatted = trimmed
    .replace(/^https?:\/\//i, "")
    .replace(/^www\./i, "")
    .replace(/(?<!\/)\/+$/, "");
  return formatted || undefined;
}

export function toClickableHref(url?: string): string | undefined {
  const trimmed = url?.trim();
  if (!trimmed) return undefined;

  const candidate = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : /^[a-z][a-z0-9+.-]*:/i.test(trimmed)
      ? ""
      : `https://${trimmed}`;
  if (!candidate) return undefined;

  try {
    const parsed = new URL(candidate);
    if (!/^https?:$/i.test(parsed.protocol)) return undefined;
    // A link in a file is ASCII, so müller.de is spelled the way browsers ask for it.
    return /^\p{ASCII}*$/u.test(candidate) ? candidate : parsed.href;
  } catch {
    return undefined;
  }
}

/** "London, UK" or "Portland, OR, US". A country already written out isn't repeated. */
function formatPlace(location: ResumeLocation = {}): string | undefined {
  const code = location.countryCode?.trim() ?? "";
  const place = joinDefined([location.city, location.region], ", ");
  // Written out already, by any of its names: "Austin, TX, USA".
  const written = code && isCountry(place?.split(",").at(-1) ?? "", code);
  return joinDefined([place, written ? "" : countryName(code)], ", ");
}

/** A contact detail as it prints, with the key an application leaves it out by. */
export interface ContactItem extends ResumeLink {
  key: string;
  /** What it is, such as "Email" or "GitHub". */
  label: string;
}

/**
 * The contact line: every contact detail of the basics, in the order it prints. The page, Tailor's
 * list and the change marks all read it.
 */
export function contactItems(basics: ResumeBasics): ContactItem[] {
  const items: ContactItem[] = [];
  const add = (key: string, label: string, text?: string, href?: string) => {
    const shown = text?.trim();
    if (shown) items.push({ key, label, text: shown, ...(href && { link: href }) });
  };
  add(CONTACT_KEYS.email, "Email", basics.email);
  add(CONTACT_KEYS.phone, "Phone", basics.phone);
  add(CONTACT_KEYS.location, "Location", formatPlace(basics.location));
  add(CONTACT_KEYS.url, "Website", formatDisplayUrl(basics.url), toClickableHref(basics.url));
  for (const { id, network, username, url } of basics.profiles ?? []) {
    add(
      contactProfileKey(id),
      network || "Link",
      url?.trim() ? formatDisplayUrl(url) : joinDefined([network, username], ": "),
      toClickableHref(url)
    );
  }
  return items;
}

export interface EntryHeaderOptions {
  dateStyle: string;
  dateText?: string;
  /** Lines print under the header, so it must not be left alone at the foot of a page. */
  hasBody?: boolean;
  margin?: Margins;
  pageMargins?: PdfMargin;
  subtitle?: string;
  subtitleMode?: "inline" | "stacked";
  subtitleStyle?: string;
  title: string;
  /** Where the title leads when clicked. */
  titleLink?: string;
  titleStyle: string;
}

export function renderEntryHeader(options: EntryHeaderOptions): Content[] {
  const {
    dateStyle,
    dateText,
    hasBody = false,
    margin = [0, 6, 0, 0],
    pageMargins,
    subtitle,
    subtitleMode = "stacked",
    subtitleStyle,
    title,
    titleLink,
    titleStyle,
  } = options;

  const headerWidth = pageMargins ? getContentWidth(pageMargins) : 0;
  const inline = subtitleMode === "inline";
  const titleNode: Content = {
    text: titleLink
      ? [{ text: title, link: titleLink }, ...(inline && subtitle ? [` - ${subtitle}`] : [])]
      : inline
        ? (joinDefined([title, subtitle], " - ") ?? title)
        : title,
    style: titleStyle,
  };

  const row = dateText
    ? {
        columns: [
          titleNode,
          {
            text: dateText,
            style: dateStyle,
            alignment: "right" as const,
            width: pageMargins ? Math.min(110, headerWidth * 0.24) : "auto",
          },
        ],
        columnGap: 12,
        margin,
        unbreakable: true,
      }
    : {
        ...titleNode,
        margin,
        unbreakable: true,
      };

  const nodes: Content[] = [row];

  if (subtitle && subtitleMode === "stacked" && subtitleStyle) {
    nodes.push({ text: subtitle, style: subtitleStyle, unbreakable: true });
  }

  // All but the last thing the entry prints move on with what follows them.
  return nodes.map((node, index) =>
    hasBody || index < nodes.length - 1 ? keepWithNext(node) : node
  );
}

/**
 * Marks a block as one that may not end a page (see keepHeadingsWithContent). The cells of a row
 * carry their own mark, so that they don't count as what the row is kept with.
 */
function keepWithNext(node: Content): Content {
  const block = node as unknown as { columns?: object[] };
  const columns = block.columns?.map((column) => ({ ...column, headlineLevel: 2 }));
  return { ...block, ...(columns && { columns }), headlineLevel: 1 } as unknown as Content;
}

export interface DividerOptions {
  color?: string;
  lineWidth?: number;
  margin?: Margins;
  pageMargins: PdfMargin;
}

export function renderDivider(options: DividerOptions): Content {
  const { color = "#d1d5db", lineWidth = 0.75, margin = [0, 4, 0, 4], pageMargins } = options;

  return {
    canvas: [
      {
        type: "line",
        x1: 0,
        x2: getContentWidth(pageMargins),
        y1: 0,
        y2: 0,
        lineColor: color,
        lineWidth,
      },
    ],
    margin,
  };
}

export interface BulletLinesOptions {
  indent?: number;
  itemGap?: number;
  margin?: Margins;
  marker?: string;
  style: string;
}

export function renderBulletLines(
  items: string[] | undefined,
  options: BulletLinesOptions
): Content[] {
  const { indent = 0, itemGap = 1, margin = [0, 2, 0, 0], marker = "-", style } = options;
  if (!items || items.length === 0) return [];
  const [, topMargin, rightMargin] = getMarginValues(margin);

  return items.map((item, index) => ({
    columns: [
      { text: marker, style, width: 10 },
      { text: item, style, width: "*" },
    ],
    columnGap: 6,
    margin: [indent, index === 0 ? topMargin : itemGap, rightMargin, 0],
  }));
}

const listedText = ({ name, keywords }: { name?: string; keywords?: string[] }) =>
  joinDefined([name, keywords?.join(", ")], ": ");

const languageText = ({ language, fluency }: ResumeLanguage) => {
  const name = language.trim();
  const level = fluency?.trim();
  return name && level ? `${name} (${level})` : name || level;
};

/** Entries on one line, with bars between them. */
const inline = <T>(entries: T[] | undefined, print: (entry: T) => string | undefined) =>
  entries?.map(print).filter(Boolean).join(SEPARATOR) || undefined;

export const formatSkillsText = (skills: ResumeSkill[] | undefined) => inline(skills, listedText);

export const formatLanguagesText = (languages: ResumeLanguage[] | undefined) =>
  inline(languages, languageText);

export const formatInterestsText = (interests: ResumeInterest[] | undefined) =>
  inline(interests, listedText);

/** An entry of a section that prints its entries one after another in the same lines. */
export interface InlineEntry {
  section: "skills" | "languages" | "interests";
  item: string;
  text: string;
}

/** Those entries in the order they print, with the text of each, to find them on the page by. */
export const inlineEntries = (resume: ResumeSchema): InlineEntry[] => {
  const of = <T extends { id: string }>(
    section: InlineEntry["section"],
    entries: T[] | undefined,
    print: (entry: T) => string | undefined
  ) => (entries ?? []).map((entry) => ({ section, item: entry.id, text: print(entry) ?? "" }));
  return [
    ...of("skills", resume.skills, listedText),
    ...of("languages", resume.languages, languageText),
    ...of("interests", resume.interests, listedText),
  ].filter(({ text }) => text);
};

export function getContentWidth(pageMargins: PdfMargin): number {
  return A4_PAGE_WIDTH - pageMargins[0] - pageMargins[2];
}

export const spacing = {
  after(bottom: number): PdfMargin {
    return [0, 0, 0, bottom];
  },
  before(top: number): PdfMargin {
    return [0, top, 0, 0];
  },
  y(top: number, bottom = top): PdfMargin {
    return [0, top, 0, bottom];
  },
};
