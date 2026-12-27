import {
  headingSection,
  isProse,
  isSectionHeading,
  namesEntry,
  takeDates,
} from "@tailory/core/parser";

/** A line of a file, the look it is set in (font and size), and whether it is a list item. */
export interface StyledLine {
  text: string;
  style: string;
  item?: boolean;
}

/** Sections made of entries, each of which has names that may be set as the headings are. */
const ENTRY_SECTIONS = new Set(["work", "volunteer", "education", "projects"]);

/** Whether lines say all there is to an entry: "University of Tartu, 2009" and "BA History". */
const isWholeEntry = (lines: StyledLine[]) => {
  const names = lines.flatMap(({ text }) =>
    (takeDates(text)?.rest ?? text).split(/\s*[|,]\s*|\s[·—–-]\s/).filter(Boolean)
  );
  const isDated = lines.some(({ text }) => takeDates(text));
  return isDated && names.length > 1 && names.some(namesEntry);
};

/**
 * Which lines of one section, set in the look of a heading, name its entries: the bold job titles
 * of a resume whose headings are bold too. The first of them stands in an entry that has begun
 * and isn't whole, or most of them read as names with dates. The others have their dates in the
 * same place.
 */
function findNames<Line extends StyledLine>(lines: Line[], alike: number[], section: string) {
  const [first] = alike;
  if (first === undefined || !ENTRY_SECTIONS.has(section)) return [];
  const above = lines.slice(0, first);
  const hasBegun =
    above.length <= 2 &&
    !above.some((line) => line.item || isProse(line.text)) &&
    !isWholeEntry(above);
  const isDated = (line?: Line) => Boolean(line && !line.item && takeDates(line.text));
  const datesAt = (at: number) => [-2, -1, 0, 1, 2].filter((offset) => isDated(lines[at + offset]));
  const names = alike.filter((at) => namesEntry(lines[at]?.text ?? ""));
  const isList = section === "projects" && alike.length > 1;
  // A name that starts an entry has dates near it, and "Systems" under a school has none.
  const starting = names.filter((at) => datesAt(at).some((offset) => offset > -2));
  if (!hasBegun && !isList && starting.length * 2 <= alike.length) return [];

  const places = datesAt(first);
  return alike.filter(
    (at) =>
      names.includes(at) || !places.length || places.some((offset) => isDated(lines[at + offset]))
  );
}

/**
 * The lines, in reading order, that open a section. Some have a name Tailory knows. The rest look
 * the way most lines that may name a section do. When a line with that look stands right under a
 * heading, as the first job does, the look isn't only for headings.
 */
export function findHeadings<Line extends StyledLine>(all: readonly Line[]): Set<Line> {
  // A list item opens no section, unless the file sets a mark in front of every heading.
  const exact = all.filter(({ text }) => isSectionHeading(text));
  const areMarked = exact.length > 1 && exact.every(({ item }) => item);
  const lines = areMarked ? all : all.filter(({ item }) => !item);

  const lookOf = ({ text, style }: Line) => `${style} ${/\p{Ll}/u.test(text) ? "" : "capitals"}`;
  const counts = new Map<string, number>();
  for (const { text } of lines) counts.set(text, (counts.get(text) ?? 0) + 1);
  const isOnce = ({ text }: Line) => counts.get(text) === 1;
  const known = lines.filter(({ text }) => isSectionHeading(text));
  // "Key Achievements" under each job names no section, and nor does "Achievements:" in a file
  // whose headings have no colon.
  const isLabel = ({ text }: Line) => text.endsWith(":");
  const once = known.filter(isOnce);
  const hasColons = once.filter(isLabel).length * 2 > once.length;
  const looks = new Set(once.filter((line) => hasColons || !isLabel(line)).map(lookOf));
  const headings = new Set(
    known.filter(
      (line) => (hasColons || !isLabel(line)) && (isOnce(line) || looks.has(lookOf(line)))
    )
  );
  const named = new Set([
    ...headings,
    ...lines.filter(
      (line) => isOnce(line) && (hasColons || !isLabel(line)) && headingSection(line.text)
    ),
  ]);
  // Above the first of them stand the name and the headline, down to the contact details.
  const first = lines.findIndex((line) => named.has(line));
  const contact = lines.findIndex(({ text }) => text.includes("@"));
  const rest = lines.slice(contact < 0 ? first : Math.min(first, contact + 1));

  for (const look of new Set([...named].map(lookOf))) {
    const alike = rest.filter((line) => lookOf(line) === look);
    const count = alike.filter((line) => named.has(line)).length;
    const isShared = rest.some((line, index) => {
      const above = rest[index - 1];
      return (
        above &&
        named.has(above) &&
        !named.has(line) &&
        [above, line].every((l) => lookOf(l) === look)
      );
    });
    if (count < 2 || count * 2 < alike.length || isShared) continue;
    const others = new Set(alike.filter((line) => !named.has(line) && /\p{L}{3}/u.test(line.text)));
    const starts = all.flatMap((line, index) =>
      headings.has(line) || (named.has(line) && lookOf(line) === look) ? [index] : []
    );
    const names = new Set(
      starts.flatMap((start, index) => {
        const inside = all.slice(start + 1, starts[index + 1]);
        const alike = inside.flatMap((line, at) => (others.has(line) ? [at] : []));
        const section = headingSection(all[start]?.text ?? "") ?? "";
        return findNames(inside, alike, section).map((at) => inside[at]);
      })
    );
    for (const line of alike)
      if (/\p{L}{3}/u.test(line.text) && !names.has(line)) headings.add(line);
  }
  return headings;
}
