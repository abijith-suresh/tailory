import { describe, expect, it } from "vitest";
import { outline, samples } from "../test/resume-layouts.ts";
import { parseResume } from "./resume-parser.ts";
import { SECTION_KEYWORDS } from "./section-keywords.ts";

const HEADINGS = new Set<string>([
  ...Object.values(SECTION_KEYWORDS).flat(),
  "contact",
  "licenses and certifications",
  "relevant research experience",
]);
/** Labels a field replaces, "Role:" among them, "to" between dates, "at" before a company, "o" bullets, countries. */
const REPLACED = new Set(
  "dates duration position held role employer company main activities to at o t e tel phone mobil email mail address linkedin github gpa cgpa uk india germany france portugal nigeria uae norway czech republic switzerland".split(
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
  const all = new Set(left);
  return words(source).filter((word) => {
    const at = left.indexOf(word);
    if (at >= 0) left.splice(at, 1);
    // The years at a company are also those of its first and last role.
    const isYear = /^(?:19|20)\d\d$/.test(word) && all.has(word);
    return at < 0 && !REPLACED.has(word) && !isYear;
  });
}

describe.each(["word", "pdf"] as const)("a resume from a %s file", (form) => {
  it.each(samples(form))("$layout", async ({ text, expected }) => {
    const { data } = await parseResume(text);
    const content = text
      .split("\n")
      .filter((line) => !HEADINGS.has(line.replace("# ", "").trim().toLowerCase()));

    expect(outline(data)).toMatchObject(expected);
    expect(missingWords(content.join("\n"), data)).toEqual([]);
  });
});
