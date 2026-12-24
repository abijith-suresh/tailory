import { describe, expect, it } from "vitest";
import { outline, samples } from "../test/resume-layouts.ts";
import { parseResume } from "./resume-parser.ts";
import { SECTION_KEYWORDS } from "./section-keywords.ts";

const HEADINGS = new Set(Object.values(SECTION_KEYWORDS).flat());
/** Labels a field replaces, the "to" between two dates, the "o" of a bullet, country codes. */
const REPLACED = new Set(
  "to o t e tel phone mobil email mail address linkedin github gpa cgpa uk india germany france".split(
    " "
  )
);

const textOf = (value: unknown): string =>
  value && typeof value === "object"
    ? Object.values(value).map(textOf).join(" ")
    : String(value ?? "");

/** The words of the source that the result holds fewer times than the source does. */
function missingWords(source: string, result: unknown): string[] {
  const words = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const left = words(textOf(result));
  return words(source).filter((word) => {
    const at = left.indexOf(word);
    if (at >= 0) left.splice(at, 1);
    return at < 0 && !REPLACED.has(word);
  });
}

describe.each(["word", "pdf"] as const)("a resume from a %s file", (form) => {
  it.each(samples(form))("$layout", async ({ text, expected }) => {
    const { data } = await parseResume(text);
    const content = text.split("\n").filter((line) => !HEADINGS.has(line.trim().toLowerCase()));

    expect(outline(data)).toMatchObject(expected);
    expect(missingWords(content.join("\n"), data)).toEqual([]);
  });
});
