import { describe, expect, it } from "vitest";

import { cityAndCountry, countryCodeOf, tidyCountry } from "./countries.ts";

describe("cityAndCountry", () => {
  it.each([
    ["Porto, Portugal", "Porto", "PT"],
    ["Austin, United States", "Austin", "US"],
    ["Leeds, U.K.", "Leeds", "GB"],
    ["Prague, Czech Republic", "Prague", "CZ"],
  ])("splits %s", (text, city, countryCode) => {
    expect(cityAndCountry(text)).toEqual({ city, countryCode });
  });

  it.each([
    "Porto",
    "Portland, OR",
    "Portland, OR, US",
    "Atlanta, Georgia",
    "12 Harbour Road, Portugal",
    "Lagos, Lagos State, Nigeria",
    ", Portugal",
  ])("leaves %s as it is", (text) => {
    expect(cityAndCountry(text)).toBeNull();
  });

  it("knows no country by a state's or a province's letters", () => {
    for (const letters of ["OR", "CA", "DE", "IN", "ON", "NL"])
      expect(countryCodeOf(letters)).toBeUndefined();
  });
});

it.each([
  ["gb", "GB"],
  ["UK", "GB"],
  ["U.S.A.", "US"],
  ["Portugal", "PT"],
  ["", ""],
  ["Atlantis", "ATLANTIS"],
])("stores the country %o as %o", (text, code) => {
  expect(tidyCountry(text)).toBe(code);
});
