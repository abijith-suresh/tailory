import type { Content, Margins } from "pdfmake/interfaces";
import { CONTACT_KEYS, contactProfileKey } from "../applications/items.ts";
import type { PdfMargin } from "../resume/design.ts";
import type { ResumeLink } from "../templates/render-model.ts";
import type {
  ResumeBasics,
  ResumeInterest,
  ResumeLanguage,
  ResumeLocation,
  ResumeSkill,
} from "../types/resume.ts";

const A4_PAGE_WIDTH = 595.28;
const countries = new Intl.DisplayNames(["en"], {
  type: "region",
  style: "short",
  fallback: "code",
});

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
    .replace(/\/+$/, "");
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
    return /^https?:$/i.test(parsed.protocol) ? candidate : undefined;
  } catch {
    return undefined;
  }
}

/** A country as a resume names it: "UK", "US", "Germany". Text that isn't a code stays as it is. */
export function countryName(code: string): string {
  return /^[a-z]{2}$/i.test(code) ? (countries.of(code.toUpperCase()) ?? code) : code;
}

/** "London, UK" or "Portland, OR, US". A country already written out isn't repeated. */
function formatPlace(location: ResumeLocation = {}): string | undefined {
  const country = countryName(location.countryCode?.trim() ?? "");
  const place = joinDefined([location.city, location.region], ", ");
  const repeated = place?.split(", ").at(-1)?.toLowerCase() === country.toLowerCase();
  return joinDefined([place, repeated ? "" : country], ", ");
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

  return nodes;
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

export interface SkillsTextOptions {
  groupSeparator?: string;
}

export function formatSkillsText(
  skills: ResumeSkill[] | undefined,
  options: SkillsTextOptions = {}
): string | undefined {
  if (!skills || skills.length === 0) return undefined;

  const separator = options.groupSeparator ?? ", ";
  const parts = skills
    .map((skill) => joinDefined([skill.name, skill.keywords?.join(", ")], ": "))
    .filter(Boolean) as string[];

  return parts.length > 0 ? parts.join(separator) : undefined;
}

export interface LanguagesTextOptions {
  groupSeparator?: string;
}

export function formatLanguagesText(
  languages: ResumeLanguage[] | undefined,
  options: LanguagesTextOptions = {}
): string | undefined {
  if (!languages || languages.length === 0) return undefined;

  const separator = options.groupSeparator ?? ", ";
  const parts = languages
    .map((language) => {
      const name = language.language.trim();
      const fluency = language.fluency?.trim();

      if (!name) {
        return fluency;
      }

      return fluency ? `${name} (${fluency})` : name;
    })
    .filter(Boolean) as string[];

  return parts.length > 0 ? parts.join(separator) : undefined;
}

export interface InterestsTextOptions {
  groupSeparator?: string;
}

export function formatInterestsText(
  interests: ResumeInterest[] | undefined,
  options: InterestsTextOptions = {}
): string | undefined {
  if (!interests || interests.length === 0) return undefined;

  const separator = options.groupSeparator ?? ", ";
  const parts = interests
    .map((interest) => joinDefined([interest.name, interest.keywords?.join(", ")], ": "))
    .filter(Boolean) as string[];

  return parts.length > 0 ? parts.join(separator) : undefined;
}

function getContentWidth(pageMargins: PdfMargin): number {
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
