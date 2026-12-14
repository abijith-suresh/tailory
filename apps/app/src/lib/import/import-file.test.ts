import { describe, expect, it, vi } from "vitest";

const pdfText = vi.hoisted(() => ({
  value: [
    "Grace Hopper",
    "grace@example.com",
    "",
    "EXPERIENCE",
    "Rear Admiral, US Navy",
    "1967 - 1986",
  ].join("\n"),
}));

vi.mock("./pdf", () => ({ extractTextFromPDF: vi.fn(async () => pdfText.value) }));

import { describeFound, findGaps, readResumeFile } from "./import-file";

const GRACE = pdfText.value;

const file = (content: string, name: string, type = "") => new File([content], name, { type });

describe("readResumeFile", () => {
  it("reads a JSON Resume file and names the fields it leaves out", async () => {
    const outcome = await readResumeFile(
      file(
        JSON.stringify({
          basics: { name: "Ada Lovelace" },
          work: [{ name: "Analytical Engine", position: "Programmer", highlights: ["Wrote it"] }],
          meta: { version: "1" },
        }),
        "ada.json",
        "application/json"
      )
    );
    if (!outcome.ok) throw new Error(outcome.error);
    expect(outcome.preview).toMatchObject({ fileName: "ada.json", kind: "json" });
    expect(outcome.preview.resume.basics.name).toBe("Ada Lovelace");
    expect(outcome.preview.resume.work?.[0]?.highlights?.[0]?.text).toBe("Wrote it");
    expect(outcome.preview.ignoredFields).toEqual(["meta"]);
    expect(outcome.preview.confidence).toBeUndefined();
  });

  it("reads a PDF's text with the parser and reports its confidence", async () => {
    const outcome = await readResumeFile(file("%PDF-1.4 ...", "grace.pdf", "application/pdf"));
    if (!outcome.ok) throw new Error(outcome.error);
    expect(outcome.preview.kind).toBe("pdf");
    expect(outcome.preview.resume.basics.name).toBe("Grace Hopper");
    expect(outcome.preview.confidence).toBeGreaterThan(0);
  });

  it("refuses a PDF whose only text is a watermark or page number", async () => {
    for (const text of ["Scanned with ExampleScanner", "Page 1 of 1"]) {
      pdfText.value = text;
      expect(await readResumeFile(file("%PDF-1.4", "scan.pdf"))).toMatchObject({ ok: false });
    }
    pdfText.value = GRACE;
  });

  it("keeps a sparse resume that has a way to reach the person", async () => {
    pdfText.value = "Sam Synthetic\nsam@example.invalid";
    const outcome = await readResumeFile(file("%PDF-1.4", "short.pdf"));
    pdfText.value = GRACE;
    if (!outcome.ok) throw new Error(outcome.error);
    expect(outcome.preview.resume.basics.email).toBe("sam@example.invalid");
    expect(findGaps(outcome.preview.resume)).toEqual(["sections"]);
  });

  it("turns bad files into a message instead of throwing", async () => {
    expect(await readResumeFile(file("hello", "notes.txt"))).toMatchObject({ ok: false });
    expect(await readResumeFile(file("not a pdf", "cv.pdf"))).toMatchObject({
      ok: false,
      error: expect.stringContaining("valid PDF"),
    });
    expect(await readResumeFile(file("{oops", "cv.json"))).toMatchObject({ ok: false });
  });
});

describe("findGaps", () => {
  it("names what a resume usually has but this one lacks", () => {
    expect(findGaps({ basics: { name: "" } })).toEqual(["name", "contact", "sections"]);
    expect(
      findGaps({
        basics: {
          name: "Ada",
          profiles: [{ id: "p", network: "GitHub", username: "ada", url: "https://x.y" }],
        },
        skills: [{ id: "s", name: "Go" }],
      })
    ).toEqual([]);
  });
});

describe("describeFound", () => {
  it("counts each section found, in reading order, and the bullets", () => {
    expect(
      describeFound({
        basics: { name: "Ada" },
        work: [
          { id: "1", name: "A", position: "B", highlights: [{ id: "h", text: "x" }] },
          { id: "2", name: "C", position: "D" },
        ],
        skills: [{ id: "s", name: "Go" }],
        education: [],
      })
    ).toEqual(["2 jobs", "1 skill group", "1 bullet"]);
  });
});
