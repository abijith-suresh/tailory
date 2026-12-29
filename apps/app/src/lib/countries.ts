/**
 * Countries and territories for the country picker: ISO 3166-1 alpha-2 codes, named as the resume
 * prints them.
 */

import { COUNTRY_ISO_CODES, countryName } from "@tailory/core";

/** `fullName` is there to search by, where the printed name is short: "United Kingdom" for "UK". */
export type Country = { code: string; name: string; fullName: string };

let cached: Country[] | undefined;

/** Every country, sorted by name. */
export function countries(): Country[] {
  if (cached) return cached;
  const full = new Intl.DisplayNames(["en"], { type: "region", fallback: "code" });
  cached = COUNTRY_ISO_CODES.map((code) => ({
    code,
    name: countryName(code),
    fullName: full.of(code) ?? code,
  })).sort((a, b) => a.name.localeCompare(b.name, "en"));
  return cached;
}
