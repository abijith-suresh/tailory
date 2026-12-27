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
  // "Key Achievements" under each job names no section.
  const texts = lines.map(({ text }) => text);
  const isNamed = ({ text }: Line) =>
    isSectionHeading(text) ||
    (Boolean(headingSection(text)) && texts.indexOf(text) === texts.lastIndexOf(text));
  const named = new Set(lines.filter(isNamed));
  const headings = new Set(lines.filter(({ text }) => isSectionHeading(text)));
  // Above the first of them stand the name and the headline, down to the contact details.
  const first = lines.findIndex((line) => named.has(line));
  const contact = lines.findIndex(({ text }) => text.includes("@"));
  const rest = lines.slice(contact < 0 ? first : Math.min(first, contact + 1));

  for (const look of new Set([...named].map(lookOf))) {
    const alike = rest.filter((line) => lookOf(line) === look);
    const known = alike.filter((line) => named.has(line)).length;
    const isShared = rest.some((line, index) => {
      const above = rest[index - 1];
      return (
        above &&
        named.has(above) &&
        !named.has(line) &&
        [above, line].every((l) => lookOf(l) === look)
      );
    });
    if (known < 2 || known * 2 < alike.length || isShared) continue;
    for (const line of alike) if (/\p{L}{3}/u.test(line.text)) headings.add(line);
  }
  return headings;
}
