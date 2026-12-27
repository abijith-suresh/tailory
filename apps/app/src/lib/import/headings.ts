import { isSectionHeading } from "@tailory/core/parser";

/** A line of a file and the look it is set in: font and size. */
export interface StyledLine {
  text: string;
  style: string;
}

/**
 * The lines, in reading order, that open a section. Some have a name Tailory knows. The rest look
 * the way those do, and follow one. When a line with that look stands right under a heading, as
 * the first job does, the look isn't only for headings.
 */
export function findHeadings<Line extends StyledLine>(lines: readonly Line[]): Set<Line> {
  const lookOf = ({ text, style }: Line) => `${style} ${/\p{Ll}/u.test(text) ? "" : "capitals"}`;
  const isKnown = ({ text }: Line) => isSectionHeading(text);
  const known = lines.filter(isKnown);
  const headings = new Set(known);
  const rest = lines.slice(lines.findIndex(isKnown));

  for (const look of new Set(known.map(lookOf))) {
    const alike = rest.filter((line) => lookOf(line) === look);
    const named = alike.filter(isKnown).length;
    const isShared = rest.some((line, index) => {
      const above = rest[index - 1];
      return (
        above && isKnown(above) && !isKnown(line) && [above, line].every((l) => lookOf(l) === look)
      );
    });
    if (named < 2 || named * 2 < alike.length || isShared) continue;
    for (const line of alike) if (/\p{L}{3}/u.test(line.text)) headings.add(line);
  }
  return headings;
}
