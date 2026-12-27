import {
  buildPdfDocument,
  contactItems,
  EMPTY_RESUME,
  type ResumeSchema,
  TEMPLATE_IDS,
  type TemplateId,
} from "@tailory/core";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { describe, expect, it } from "vitest";

import { entryChangeInput } from "../../server/profile-input";
import { loadPdfMake } from "../../server/render";
import { renderHtml } from "../render.testing";
import { BasicsPane } from "./ProfilePanes";
import { blankEntry, type FieldSpec, SECTIONS } from "./sections";

// Fills in every field the profile editor offers with a value of its own, prints the resume in
// every template and finds each one. A new field that doesn't print fails here.

/** What to look for on the page: text, or where a click leads. */
type Wanted = { field: string; text?: string; link?: string };

const wanted: Wanted[] = [];
let count = 0;

/** A value for a field of this kind, noting what of it must be on the page. */
const fill = (field: string, kind: FieldSpec["kind"] = "text"): string | string[] => {
  const n = ++count;
  if (kind === "list") {
    const items = [`Item${n}a`, `Item${n}b`];
    wanted.push(...items.map((text) => ({ field, text })));
    return items;
  }
  if (kind === "link") {
    const link = `https://site${n}.example/`;
    wanted.push({ field, link });
    return link;
  }
  const value =
    kind === "month" || kind === "end"
      ? `${kind === "end" ? "Feb" : "Jan"} ${1900 + n}`
      : kind === "fluency"
        ? "Conversational"
        : `Value${n}x`;
  wanted.push({ field, text: value });
  return value;
};

/** The basics, by the label each field has on the page. */
const BASICS: Record<string, (basics: ResumeSchema["basics"]) => void> = {
  Name: (basics) => {
    basics.name = fill("basics.name") as string;
  },
  Headline: (basics) => {
    basics.label = fill("basics.label") as string;
  },
  Email: (basics) => {
    basics.email = fill("basics.email") as string;
  },
  Phone: (basics) => {
    basics.phone = fill("basics.phone") as string;
  },
  City: (basics) => {
    basics.location = { ...basics.location, city: fill("basics.city") as string };
  },
  Region: (basics) => {
    basics.location = { ...basics.location, region: fill("basics.region") as string };
  },
  Country: (basics) => {
    basics.location = { ...basics.location, countryCode: "NZ" };
    wanted.push({ field: "basics.countryCode", text: "New Zealand" });
  },
  Website: (basics) => {
    basics.url = fill("basics.url", "link") as string;
  },
  "Link 1": (basics) => {
    const url = fill("basics.profiles", "link") as string;
    basics.profiles = [{ id: "link", network: "Website", username: "", url }];
  },
};

const resume = structuredClone(EMPTY_RESUME) as ResumeSchema;
for (const set of Object.values(BASICS)) set(resume.basics);
resume.basics.summary = fill("basics.summary", "textarea") as string;
for (const spec of SECTIONS) {
  const entry = blankEntry(spec, spec.key);
  for (const field of spec.fields) {
    entry[field.key] = fill(`${spec.key}.${field.key}`, field.kind);
  }
  if (spec.lines) {
    entry.highlights = [{ id: `${spec.key}-line`, text: fill(`${spec.key}.lines`) as string }];
  }
  Object.assign(resume, { [spec.key]: [entry] });
}

/** The printed PDF's text, without spaces since a line may wrap anywhere, and its links. */
const print = async (template: TemplateId) => {
  const pdfMake = await loadPdfMake();
  const bytes = await pdfMake.createPdf(buildPdfDocument(resume, template)).getBuffer();
  const pdf = await getDocument({ data: new Uint8Array(bytes), verbosity: 0 }).promise;
  let text = "";
  const links: string[] = [];
  for (let number = 1; number <= pdf.numPages; number++) {
    const page = await pdf.getPage(number);
    const { items } = await page.getTextContent();
    text += items.map((item) => ("str" in item ? item.str : "")).join("");
    links.push(...(await page.getAnnotations()).map((annotation) => annotation.url as string));
  }
  return { text: text.replace(/\s/g, ""), links };
};

describe("every field of the profile", () => {
  it("has a value here for each field of the basics", () => {
    const linked = { ...EMPTY_RESUME.basics, profiles: resume.basics.profiles };
    const page = renderHtml(() => (
      <BasicsPane resume={{ ...EMPTY_RESUME, basics: linked }} edit={() => {}} />
    ));
    const labels = [...page.querySelectorAll("label")].map((label) => label.textContent);
    expect(labels).toEqual(Object.keys(BASICS));
  });

  it("has an input for each field of an entry", () => {
    // Every field the resume has, as an agent may write it. A skill level never prints.
    const missing = SECTIONS.flatMap((spec) =>
      Object.keys(entryChangeInput(spec.key).shape)
        .filter((key) => !spec.fields.some((field) => field.key === key))
        .map((key) => `${spec.key}.${key}`)
    );
    expect(missing).toEqual(["skills.level"]);
  });

  it.each(TEMPLATE_IDS)("prints in %s", async (template) => {
    const { text, links } = await print(template);
    const missing = wanted.filter((value) =>
      value.link
        ? !links.includes(value.link)
        : !text.includes(value.text?.replace(/\s/g, "") ?? "")
    );
    expect(missing).toEqual([]);
  });
});

/** The text of each page line by line, and how far right the text reaches. */
const printedLines = async (of: ResumeSchema, template: TemplateId) => {
  const pdfMake = await loadPdfMake();
  const bytes = await pdfMake.createPdf(buildPdfDocument(of, template)).getBuffer();
  const pdf = await getDocument({ data: new Uint8Array(bytes), verbosity: 0 }).promise;
  const pages: string[][] = [];
  let right = 0;
  for (let number = 1; number <= pdf.numPages; number++) {
    const lines = new Map<number, string>();
    for (const item of (await (await pdf.getPage(number)).getTextContent()).items) {
      if (!("str" in item)) continue;
      const y = Math.round(item.transform[5] as number);
      lines.set(y, (lines.get(y) ?? "") + item.str);
      right = Math.max(right, (item.transform[4] as number) + item.width);
    }
    pages.push([...lines.values()].map((line) => line.replaceAll("\u00a0", " ").trim()));
  }
  return { pages, right };
};

const linked = (urls: string[]): ResumeSchema => {
  const of = structuredClone(EMPTY_RESUME) as ResumeSchema;
  of.basics.name = "Maya Fernandes";
  of.basics.profiles = urls.map((url, index) => ({
    id: `${index}`,
    network: "Code",
    username: "",
    url,
  }));
  return of;
};

describe("a contact line too long for one line", () => {
  // Addresses with a place to break after every other character, so a line's end falls on one.
  const long = structuredClone(EMPTY_RESUME) as ResumeSchema;
  long.basics.name = "Maya Fernandes";
  long.basics.profiles = Array.from({ length: 40 }, (_, index) => ({
    id: `${index}`,
    network: "Code",
    username: "",
    url: `https://code.example/a-b-c-d-e-f-g-h-i-j-k-l-m-n-${"o".repeat(index % 7)}-${index}`,
  }));

  it.each(TEMPLATE_IDS)("breaks only between items in %s", async (template) => {
    const lines = (await printedLines(long, template)).pages.flat();
    for (const { text } of contactItems(long.basics)) {
      expect(lines.some((line) => line.includes(text))).toBe(true);
    }
    expect(lines.filter((line) => line.startsWith("|"))).toEqual([]);
  });
});

describe("a contact item", () => {
  const PAGE_WIDTH = 595.28;

  // 81 to 100 characters: more than a count would allow, but narrow enough for one line.
  const narrow = linked(
    Array.from(
      { length: 12 },
      (_, index) => `https://il.io/${"i-".repeat(38 + (index % 7))}${index}`
    )
  );
  // Under 80 characters, but wider than the page.
  const wide = linked([`https://example.com/${"WWWW-".repeat(11)}`]);

  it.each(TEMPLATE_IDS)("that fits a line stays whole in %s", async (template) => {
    const lines = (await printedLines(narrow, template)).pages.flat();
    const texts = contactItems(narrow.basics).map((item) => item.text);
    expect(texts.every((text) => text.length > 80 && text.length <= 100)).toBe(true);
    expect(texts.filter((text) => !lines.some((line) => line.includes(text)))).toEqual([]);
  });

  it.each(TEMPLATE_IDS)("wider than the page stays on it in %s", async (template) => {
    expect((await printedLines(wide, template)).right).toBeLessThan(PAGE_WIDTH - 30);
  });
});

describe("a page break", () => {
  const PAIRS = [0, 1, 2].flatMap((n) => [
    [`School ${n}`, `Degree${n}`],
    [`Referee ${n}`, `Vouches${n}`],
    [`Certificate ${n}`, `Issuer${n}`],
  ]);
  const HEADINGS = [
    ["EDUCATION", "School 0"],
    ["REFERENCES", "Referee 0"],
    ["CERTIFICATIONS", "Certificate 0"],
  ];

  /** A resume whose last entries move down the page by one bullet at a time. */
  const filled = (bullets: number) => {
    const of = structuredClone(EMPTY_RESUME) as ResumeSchema;
    of.basics.name = "Maya Fernandes";
    of.work = [
      {
        id: "job",
        name: "Acme",
        position: "Engineer",
        highlights: Array.from({ length: bullets }, (_, n) => ({ id: `${n}`, text: `Did ${n}` })),
      },
    ];
    of.education = [0, 1, 2].map((n) => ({
      id: `e${n}`,
      institution: `School ${n}`,
      studyType: `Degree${n}`,
    }));
    of.references = [0, 1, 2].map((n) => ({
      id: `r${n}`,
      name: `Referee ${n}`,
      reference: `Vouches${n}`,
    }));
    of.certificates = [0, 1, 2].map((n) => ({
      id: `c${n}`,
      name: `Certificate ${n}`,
      issuer: `Issuer${n}`,
    }));
    return of;
  };

  it.each(TEMPLATE_IDS)(
    "keeps a name with what is under it, and a title with its first entry, in %s",
    async (template) => {
      const split: string[] = [];
      for (let bullets = 14; bullets <= 62; bullets++) {
        const { pages } = await printedLines(filled(bullets), template);
        const pageOf = (start: string) =>
          pages.findIndex((lines) => lines.some((line) => line.includes(start)));
        for (const [above, below] of [...PAIRS, ...HEADINGS]) {
          if (pageOf(above as string) !== pageOf(below as string)) {
            split.push(`${bullets} bullets: ${above} / ${below}`);
          }
        }
      }
      expect(split).toEqual([]);
    }
  );
});
