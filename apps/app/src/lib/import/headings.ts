import { headingSection, isSectionHeading } from "@tailory/core/parser";

/** A line of a file and the look it is set in: font and size. */
export interface StyledLine {
  text: string;
  style: string;
}

/**
 * The lines, in reading order, that open a section. Some have a name Tailory knows. The rest look
 * the way most lines that may name a section do. When a line with that look stands right under a
 * heading, as the first job does, the look isn't only for headings.
 */
export function findHeadings<Line extends StyledLine>(lines: readonly Line[]): Set<Line> {
  const lookOf = ({ text, style }: Line) => `${style} ${/\p{Ll}/u.test(text) ? "" : "capitals"}`;
  const texts = lines.map(({ text }) => text);
  const isOnce = ({ text }: Line) => texts.indexOf(text) === texts.lastIndexOf(text);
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
    for (const line of alike) if (/\p{L}{3}/u.test(line.text)) headings.add(line);
  }
  return headings;
}
