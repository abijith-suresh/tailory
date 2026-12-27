import { describe, expect, it } from "vitest";

import { describeFound, findGaps, readResumeFile, swapRoles } from "./import-file";

// PDF and Word files need the browser's readers: e2e/import.spec.ts reads real ones.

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

  it("turns bad files into a message that names them", async () => {
    for (const [content, name] of [
      ["hello", "notes.txt"],
      ["not a pdf", "cv.pdf"],
      ["{oops", "cv.json"],
      ['{"work": {}}', "work.json"],
      ["{}", "empty.json"],
    ] as const) {
      expect(await readResumeFile(file(content, name))).toEqual({
        ok: false,
        error: expect.stringContaining(name),
      });
    }
  });
});

describe("swapRoles", () => {
  it("leaves a job that was read with certainty as it is", () => {
    const work = [
      { id: "1", name: "Northwind", position: "Analyst" },
      { id: "2", name: "Lumen", position: "Vega" },
    ];
    expect(swapRoles({ basics: { name: "Ada" }, work }, ["2"]).work).toEqual([
      work[0],
      { id: "2", name: "Vega", position: "Lumen" },
    ]);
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
    ).toEqual(["work"]);
    expect(
      findGaps({
        basics: { name: "Ada", email: "ada@x.com" },
        work: [{ id: "j", name: "", position: "", summary: "2010 – 2014 | Filing" }],
      })
    ).toEqual(["jobNames"]);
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
