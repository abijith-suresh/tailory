import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

// Holds the app to one scale (tokens.css). It reads the stylesheets as text.

const styles = import.meta.dirname;
const source = join(styles, "..");
const files = (dir: string, end: RegExp) =>
  readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((name) => end.test(name))
    .map((name) => join(dir, name));
const read = (file: string) => readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

interface Declaration {
  file: string;
  selector: string;
  property: string;
  value: string;
}

const sheets = files(styles, /\.css$/).map((path) => ({
  file: relative(styles, path).replaceAll("\\", "/"),
  text: read(path),
}));
const media = sheets.flatMap(({ file, text }) =>
  [...text.matchAll(/@media\s+([^{]+)\{/g)].map((match) => ({
    file,
    query: match[1]?.trim() ?? "",
  }))
);
const declarations = sheets.flatMap(({ file, text }) => {
  const found: Declaration[] = [];
  const open: string[] = [];
  // Cuts at braces and semicolons; quoted strings and brackets are kept whole.
  for (const [, chunk = "", end] of text.matchAll(
    /((?:"[^"]*"|'[^']*'|\([^()]*(?:\([^()]*(?:\([^()]*\)[^()]*)*\)[^()]*)*\)|[^{};"'(])*)([{};])/g
  )) {
    if (end === "{") {
      open.push(chunk.trim().replace(/\s+/g, " "));
      continue;
    }
    const [, property, value] = chunk.match(/^\s*([\w-]+)\s*:([\s\S]*)$/) ?? [];
    if (property && value) {
      const selector = open.at(-1) ?? "";
      found.push({ file, selector, property, value: value.trim().replace(/\s+/g, " ") });
    }
    if (end === "}") open.pop();
  }
  return found;
});

const COLOUR =
  /#[\da-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|light-dark|color)\(|(?<![-\w])(?:white|black|red|green|blue|gr[ae]y|silver|yellow|orange|purple|pink)(?![-\w])/i;
const SPACE = /^(?:(?:row-|column-)?gap|(?:padding|margin)(?:-[\w-]+)?)$/;
const LENGTH = /(?<![-\w.])(\d*\.?\d+)(px|rem|em|%|[sld]?v[hwib]|ch|ex|pt)/g;
/** A value made of nothing but tokens and keywords. */
const tokenOnly = (value: string) =>
  !/\d/.test(
    value.replace(/var\(--[\w-]+\)/g, "").replace(/\bcalc\(|\*\s*-1\b|(?<![\d.])0(?![\d.])/g, "")
  );

/** What is wrong with a declaration outside tokens.css, if anything. */
function fault({ property, value }: Declaration): string | undefined {
  if (COLOUR.test(value.replace(/"[^"]*"/g, ""))) return "raw colour";
  if (/^(?:font-size|line-height|font)$/.test(property) && !tokenOnly(value))
    return "raw text size";
  if (property === "font-weight" && !tokenOnly(value)) return "raw weight";
  if (/^border-(?:[\w-]+-)?radius$/.test(property) && !tokenOnly(value)) return "raw corner";
  if (SPACE.test(property)) {
    for (const [, number, unit] of value.matchAll(LENGTH)) {
      const px = unit === "px" ? Number(number) : unit === "rem" ? Number(number) * 16 : Infinity;
      if (Number(number) !== 0 && px > 3) return "raw spacing";
    }
  }
}

/** The printed page follows the paper, not the app. Nothing else may be listed here. */
const PAPER: { file: string; selector: string; property: string; reason: string }[] = [
  {
    file: "components/skeleton.css",
    selector: ".skeleton-sheet",
    property: "padding",
    reason: "the margins of a drawn page, as a share of the paper",
  },
];

const listed = (rule: Declaration) =>
  PAPER.find(
    (paper) =>
      paper.file === rule.file &&
      paper.selector === rule.selector &&
      paper.property === rule.property
  );

describe("the stylesheets keep to one scale", () => {
  it("take colours, text, corners and spacing from tokens.css", () => {
    const faults = declarations
      // @font-face says which weights a file holds; it sets none.
      .filter((rule) => rule.file !== "tokens.css" && rule.selector !== "@font-face")
      .filter((rule) => !listed(rule))
      .flatMap((rule) => {
        const wrong = fault(rule);
        return wrong
          ? [`${wrong}: ${rule.file} ${rule.selector} { ${rule.property}: ${rule.value} }`]
          : [];
      });
    expect(faults).toEqual([]);
  });

  it("list no exception that isn't needed", () => {
    const stale = PAPER.filter(
      (paper) => !declarations.some((rule) => listed(rule) === paper && fault(rule))
    );
    expect(stale).toEqual([]);
  });

  it("have two widths where the layout changes", () => {
    const WIDTHS = ["max-width: 45rem", "max-width: 63.99rem", "min-width: 64rem"];
    const others = media.filter(({ query }) =>
      // Each bracketed condition that asks about a width, in either syntax.
      (query.match(/\([^()]*width[^()]*\)/g) ?? []).some(
        (condition) => !WIDTHS.includes(condition.slice(1, -1).trim())
      )
    );
    expect(others).toEqual([]);
  });

  it("leave shared components as they are on every screen", () => {
    /** The classes of the elements a rule styles: not those it only looks for around or in them. */
    const styled = (file: string, text: string) =>
      [...text.matchAll(/([^{};]+)\{/g)]
        .map((match) => (match[1] ?? "").trim().replace(/\s+/g, " "))
        .filter((selector) => !/^(?:@|from\b|to\b|\d)/.test(selector))
        .flatMap((selector) => {
          let bare = selector.replace(/\[[^\]]*\]/g, "");
          // Innermost brackets first. What :is() and :where() list is the element itself.
          while (/\([^()]*\)/.test(bare)) {
            bare = bare.replace(/(:[\w-]+)?\(([^()]*)\)/g, (_, name: string, inner: string) =>
              /^:(?:is|where)$/.test(name) ? inner.replaceAll(",", "") : ""
            );
          }
          return bare
            .split(",")
            .flatMap(
              (one) =>
                one
                  .trim()
                  .split(/[\s>+~]+/)
                  .at(-1)
                  ?.match(/\.[\w-]+/g) ?? []
            )
            .map((name) => ({ file, selector, name }));
        });
    const all = sheets.flatMap(({ file, text }) => styled(file, text));
    const shared = new Set(
      all
        .filter(({ file }) => file.startsWith("components/") || file === "layout.css")
        .map(({ name }) => name)
    );
    const faults = all.filter(({ file, name }) => file.startsWith("screens/") && shared.has(name));
    expect(shared.size).toBeGreaterThan(100);
    expect(faults).toEqual([]);
  });

  const code = [...sheets.map(({ text }) => text), ...files(source, /\.tsx?$/).map(read)].join(
    "\n"
  );

  it("name no property that nothing sets", () => {
    // Set in a stylesheet, registered with @property, or set from a component.
    const set = new Set(
      [
        ...code.matchAll(/(--[\w-]+)["']?\s*:|(?:@property\s+|setProperty\(\s*["'])(--[\w-]+)/g),
      ].map((match) => match[1] ?? match[2])
    );
    const missing = [...code.matchAll(/var\(\s*(--[\w-]+)\s*\)/g)]
      .map((match) => match[1] ?? "")
      .filter((name) => !set.has(name));
    expect([...new Set(missing)]).toEqual([]);
  });

  it("have no token that is unused or another's alias", () => {
    const tokens = declarations.filter(
      (rule) => rule.file === "tokens.css" && rule.property.startsWith("--")
    );
    const unused = tokens.filter(
      ({ property }) => !new RegExp(`var\\(\\s*${property}(?![\\w-])`).test(code)
    );
    const aliases = tokens.filter(({ value }) => /^var\(--[\w-]+\)$/.test(value));
    expect([...new Set(unused.map(({ property }) => property))]).toEqual([]);
    expect(aliases.map(({ property }) => property)).toEqual([]);
  });
});
