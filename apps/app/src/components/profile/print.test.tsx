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

/** Fields the editor has no input for, which an import or an agent can fill. */
const UNLISTED: Record<string, FieldSpec[]> = {
  education: [{ key: "url", label: "Link", kind: "link" }],
  projects: [
    { key: "roles", label: "Roles", kind: "list" },
    { key: "keywords", label: "Keywords", kind: "list" },
    { key: "type", label: "Type" },
  ],
};

const resume = structuredClone(EMPTY_RESUME) as ResumeSchema;
for (const set of Object.values(BASICS)) set(resume.basics);
resume.basics.summary = fill("basics.summary", "textarea") as string;
for (const spec of SECTIONS) {
  const entry = blankEntry(spec, spec.key);
  for (const field of [...spec.fields, ...(UNLISTED[spec.key] ?? [])]) {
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

/** The first page's text, line by line. */
const printedLines = async (of: ResumeSchema, template: TemplateId) => {
  const pdfMake = await loadPdfMake();
  const bytes = await pdfMake.createPdf(buildPdfDocument(of, template)).getBuffer();
  const pdf = await getDocument({ data: new Uint8Array(bytes), verbosity: 0 }).promise;
  const lines = new Map<number, string>();
  for (const item of (await (await pdf.getPage(1)).getTextContent()).items) {
    if (!("str" in item)) continue;
    const y = Math.round(item.transform[5] as number);
    lines.set(y, (lines.get(y) ?? "") + item.str);
  }
  return [...lines.values()].map((line) => line.replaceAll("\u00a0", " ").trim());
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
    const lines = await printedLines(long, template);
    for (const { text } of contactItems(long.basics)) {
      expect(lines.some((line) => line.includes(text))).toBe(true);
    }
    expect(lines.filter((line) => line.startsWith("|"))).toEqual([]);
  });
});
