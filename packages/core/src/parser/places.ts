import { COUNTRY_CODES } from "../resume/countries.ts";
import type { ResumeLocation } from "../types/resume.ts";
import { wordCount } from "./lines.ts";

/** Every country by its English name. */
const COUNTRIES = new Set(
  (() => {
    const names = new Intl.DisplayNames(["en"], { type: "region", fallback: "none" });
    const letters = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];
    return letters.flatMap((a) => letters.map((b) => names.of(a + b)?.toLowerCase()));
  })()
);
for (const name of ["czech republic", "england", "scotland", "turkey", "uae", "uk", "usa", "wales"])
  COUNTRIES.add(name);

/** The two or three parts of "City, Region" or "City, Region, Country", whatever they name. */
function placeParts(text: string): string[] | null {
  const parts = text.split(",").map((part) => part.trim());
  const isPlace =
    (parts.length === 2 || parts.length === 3) &&
    parts.every(
      (part) => /^\p{Lu}[\p{L}\s.'’-]*(?: \d{5}(?:-\d{4})?)?$/u.test(part) && wordCount(part) <= 4
    );
  return isPlace ? parts : null;
}

/** Whether text ends as a place does, in a country or a two-letter region: "Austin, TX 78701". */
export function isPlace(text: string): boolean {
  const last = placeParts(text)?.at(-1) ?? "";
  return COUNTRIES.has(last.toLowerCase()) || /^[A-Z]{2}(?: [\d-]+)?$/.test(last);
}

/** A name in capitals, as a city's is: "Berlin", "New York". */
export const isCity = (text: string) =>
  /^\p{Lu}[\p{L}.'’-]*(?:\s\p{Lu}[\p{L}.'’-]*){0,3}$/u.test(text);

/** Two or three such names, such as "Austin, Texas". "Writer, Editor" looks the same. */
export const mayBePlace = (text: string) => Boolean(placeParts(text)?.every(isCity));

export function readPlace(text: string): ResumeLocation {
  const [city = text, ...rest] = placeParts(text) ?? [];
  const country = COUNTRY_CODES[rest.at(-1)?.toLowerCase() ?? ""];
  if (country) rest.pop();
  return {
    city,
    ...(rest.length ? { region: rest.join(", ") } : {}),
    ...(country ? { countryCode: country } : {}),
  };
}

/** States and provinces that a line can end in: "Acme Corp, Austin, TX". */
const REGIONS = new Set(
  (
    "AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM " +
    "NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC AB BC MB NB NL NS ON PE QC SK"
  ).split(" ")
);

/** Whether text ends in a country, a known region or a ZIP code, so that it can't be "Siemens, AG". */
export function isKnownPlace(text: string): boolean {
  const last = placeParts(text)?.at(-1) ?? "";
  return (
    COUNTRIES.has(last.toLowerCase()) ||
    REGIONS.has(last.replace(/ [\d-]+$/, "")) ||
    / \d{5}(?:-\d{4})?$/.test(last)
  );
}

/** Whether text is a place and nothing else: "Leeds, United Kingdom", not "Acme, Austin, TX". */
export const isOnlyPlace = (text: string) => isKnownPlace(text) && !splitPlace(text).place;

/** "Acme Corp, Austin, TX" as a name and the place it ends with. */
export function splitPlace(text: string): { name: string; place: string } {
  const parts = text.split(/,\s+/);
  const place = parts.slice(-2).join(", ");
  // "Nurse, ICU Austin, TX" lost a space before its city.
  const isCut = /\p{Lu}{2} \p{Lu}\p{Ll}/u.test(place);
  if (parts.length < 3 || isCut || !isKnownPlace(place)) return { name: text, place: "" };
  return { name: parts.slice(0, -2).join(", "), place };
}

/** A town before its postcode: "Swindon SN3 2PZ". */
const POSTCODE_RE = /(\p{Lu}\p{L}+(?:[ -]\p{L}+){0,2}),? [A-Z]{1,2}\d[A-Z\d]? \d[A-Z]{2}\b/gu;

/** Cities that need no country beside them: those the clock is named after, and those `text` places. */
export function findCities(text: string): Set<string> {
  const zones = Intl.supportedValuesOf("timeZone").map((zone) => zone.split("/").at(-1) ?? "");
  const placed = [...text.matchAll(/(\p{Lu}[\p{L}.'’ -]{1,30}), (\p{Lu}[\p{L} ]+)/gu)]
    .filter(([, city = "", region = ""]) => isPlace(`${city}, ${region.trim()}`))
    .map(([, city = ""]) => city);
  const posted = [...text.matchAll(POSTCODE_RE)].map(([, town = ""]) => town);
  return new Set([...zones.map((zone) => zone.replaceAll("_", " ")), ...placed, ...posted]);
}
