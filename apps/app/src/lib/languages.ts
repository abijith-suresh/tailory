/** Language names to suggest. They are no limit: a resume takes whatever is typed. */

const LETTERS = "abcdefghijklmnopqrstuvwxyz";

let cached: string[] | undefined;

/**
 * Every language the browser has an English name for, by two-letter code, sorted. The browser has
 * no list of them, so each pair of letters is asked for.
 */
export function languageNames(): string[] {
  if (cached) return cached;
  const names = new Intl.DisplayNames(["en"], { type: "language", fallback: "none" });
  const found = new Set<string>();
  for (const first of LETTERS) {
    for (const second of LETTERS) {
      const name = names.of(first + second);
      if (name) found.add(name);
    }
  }
  cached = [...found].sort((a, b) => a.localeCompare(b, "en"));
  return cached;
}
