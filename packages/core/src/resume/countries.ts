// Countries, as resumes name them.

/** The ISO 3166-1 alpha-2 code of every country and territory. */
export const COUNTRY_ISO_CODES: readonly string[] = (
  "AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR " +
  "BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ " +
  "EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW " +
  "GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY " +
  "KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV " +
  "MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY " +
  "QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG " +
  "TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA " +
  "ZM ZW"
).split(" ");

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
  us: "US",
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

const codesByName = new Map<string, string>();
/** The code of the country `name` names. None for Georgia, which is a state too. */
export function countryCodeOf(name: string): string | undefined {
  if (codesByName.size === 0) {
    const long = new Intl.DisplayNames(["en"], { type: "region" });
    for (const code of COUNTRY_ISO_CODES) {
      for (const names of [long, short, ...others]) {
        const known = names.of(code);
        if (known && known !== code) codesByName.set(plain(known), code);
      }
    }
    for (const [known, code] of Object.entries({ ...COUNTRY_CODES, ...ALSO })) {
      codesByName.set(known, code);
    }
    codesByName.delete("georgia");
  }
  return codesByName.get(plain(name));
}

/** A country as it is stored: its code, also from "UK" or "Portugal". Other text stays, in capitals. */
export const tidyCountry = (text: string): string => {
  const code = text.toUpperCase();
  return COUNTRY_ISO_CODES.includes(code) ? code : (countryCodeOf(text) ?? code);
};

/** "Porto, Portugal" as a city and its country. Null for anything less clear. */
export function cityAndCountry(text: string): { city: string; countryCode: string } | null {
  const [city = "", name = "", ...more] = text.split(",").map((part) => part.trim());
  const code = countryCodeOf(name);
  return city && code && more.length === 0 && !/\d/.test(text) ? { city, countryCode: code } : null;
}
