// Countries, as resumes name them.

/** Names a resume writes a country by, to its ISO 3166-1 alpha-2 code. */
export const COUNTRY_CODES: Record<string, string> = {
  australia: "AU",
  canada: "CA",
  france: "FR",
  germany: "DE",
  india: "IN",
  uk: "GB",
  "united kingdom": "GB",
  "united states": "US",
  usa: "US",
};

const short = new Intl.DisplayNames(["en"], { type: "region", style: "short", fallback: "code" });
const others = (["long", "narrow"] as const).map(
  (style) => new Intl.DisplayNames(["en"], { type: "region", style, fallback: "code" })
);

/** Names Intl and the list above don't have. */
const ALSO: Record<string, string> = {
  "great britain": "GB",
  "united states of america": "US",
  uae: "AE",
  "czech republic": "CZ",
  turkey: "TR",
  holland: "NL",
};

/** A name without its dots, accents and "the": "U.S.A." is "usa". */
const plain = (name: string) =>
  name
    .normalize("NFD")
    .replace(/\p{Diacritic}|\./gu, "")
    .replace(/[\u2018\u2019\u02bc]/g, "'")
    .trim()
    .toLowerCase()
    .replace(/^the /, "");

const isCode = (code: string) => /^[a-z]{2}$/i.test(code);

/** A country as a resume names it: "UK", "US", "Germany". Text that isn't a code stays as it is. */
export function countryName(code: string): string {
  return isCode(code) ? (short.of(code.toUpperCase()) ?? code) : code;
}

/** Whether `text` is one of the names of the country with this code, or the code itself. */
export function isCountry(text: string, code: string): boolean {
  if (!isCode(code)) return plain(text) === plain(code);
  const iso = code.toUpperCase();
  const name = plain(text);
  return (
    [iso, short.of(iso), ...others.map((names) => names.of(iso))].some(
      (known) => known !== undefined && plain(known) === name
    ) || (COUNTRY_CODES[name] ?? ALSO[name]) === iso
  );
}
