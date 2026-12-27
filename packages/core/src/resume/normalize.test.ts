import { describe, expect, it } from "vitest";
import { EMPTY_RESUME, type ResumeSchema } from "../types/resume.ts";
import {
  normalizeResume,
  normalizeUrl,
  ResumeExportValidationError,
  validateResumeForExport,
} from "./normalize.ts";

type DeepPartial<T> = {
  [K in keyof T]?: T[K] extends Array<infer U>
    ? DeepPartial<U>[]
    : T[K] extends object
      ? DeepPartial<T[K]>
      : T[K];
};

function createResume(overrides?: DeepPartial<ResumeSchema>): ResumeSchema {
  return {
    ...structuredClone(EMPTY_RESUME),
    ...overrides,
    basics: {
      ...structuredClone(EMPTY_RESUME.basics),
      ...overrides?.basics,
      location: {
        ...structuredClone(EMPTY_RESUME.basics.location ?? {}),
        ...overrides?.basics?.location,
      },
    },
  };
}

describe("normalizeUrl", () => {
  it.each([
    ["https://en.wikipedia.org/wiki/Rust_(programming_language)", undefined],
    [
      "https://en.wikipedia.org/wiki/Rust_(programming_language).",
      "https://en.wikipedia.org/wiki/Rust_(programming_language)",
    ],
    [
      "https://en.wikipedia.org/wiki/Rust_(programming_language)),",
      "https://en.wikipedia.org/wiki/Rust_(programming_language)",
    ],
    ["https://acme.com/careers).", "https://acme.com/careers"],
    ["example.com?x=1", "https://example.com/?x=1"],
    ["example.com#work", "https://example.com/#work"],
    ["example.com:8080/x", "https://example.com:8080/x"],
    ["müller.de", "https://müller.de"],
    ["https://Müller.de/über?x=1", "https://müller.de/%C3%BCber?x=1"],
    ["пример.рф", "https://пример.рф"],
    ["xn--mller-kva.de", "https://xn--mller-kva.de"],
  ])("reads %s", (text, url = text) => {
    expect(normalizeUrl(text)).toBe(url);
    expect(normalizeUrl(url)).toBe(url);
  });

  it.each(["mailto:ada@example.com", "ada@example.com", "my site", "hello", "doi:10.1/x"])(
    "takes %s for no web address",
    (text) => expect(normalizeUrl(text)).toBeUndefined()
  );
});

describe("what is stored reads back as itself", () => {
  const cleaned = (value: string) =>
    normalizeResume(
      createResume({
        basics: {
          name: "Ada",
          url: value,
          profiles: [{ id: "p", network: "", username: "", url: value }],
        },
        work: [
          { id: "w", name: "Acme", position: "", startDate: value, endDate: value, url: value },
        ],
      })
    );

  it.each([
    "2019 . . .",
    "mar 2021 ,.",
    "present .",
    "https://a.com/x . .",
    "http://a.com&now'）",
    "http://a.compresent./",
    "github.com/-.\u0000.",
    "https://github.com/%20a%20",
    "müller。de",
    "http://ſtraße.de:80/ß",
    "https://İstanbul.example.",
  ])("cleans %j once and for all", (value) => {
    const once = cleaned(value);

    expect(normalizeResume(once)).toEqual(once);
  });

  it("takes no time over a long run of brackets or dots", () => {
    const started = performance.now();

    expect(normalizeUrl(`https://a.com/x${")".repeat(40_000)}`)).toBe("https://a.com/x");
    for (const run of ["ü", "ü.", "a.", "a"]) normalizeUrl(`${run.repeat(50_000)}!`);
    expect(cleaned(`${".".repeat(100_000)}x`).work?.[0]?.startDate).toHaveLength(100_001);
    expect(performance.now() - started).toBeLessThan(2000);
  });
});

describe("normalizeResume", () => {
  it("trims fields, normalizes urls and dates, and prunes empty items", () => {
    const normalized = normalizeResume(
      createResume({
        basics: {
          name: "  Jane Doe  ",
          url: "janedoe.dev/portfolio ",
          summary: "  Built products at scale.  ",
          location: { city: "  New York ", countryCode: " us " },
        },
        work: [
          {
            id: "work-1",
            name: "  Acme Corp  ",
            position: " Senior Engineer ",
            startDate: "january 2021",
            endDate: "current",
            url: "www.acme.com/careers",
            highlights: [
              { id: "h1", text: "  Led launch  " },
              { id: "h2", text: "   " },
            ],
          },
          {
            id: "work-2",
            name: " ",
            position: "",
            highlights: [{ id: "h3", text: "  " }],
          },
        ],
        projects: [
          {
            id: "project-1",
            name: " Portfolio ",
            url: "github.com/jane/portfolio",
            highlights: [
              { id: "h4", text: "  Shipped it  " },
              { id: "h5", text: "" },
            ],
          },
          {
            id: "project-2",
            name: " ",
            description: "  ",
            highlights: [{ id: "h6", text: " " }],
          },
        ],
        skills: [
          { id: "skill-1", name: " TypeScript ", keywords: ["  testing  ", ""] },
          { id: "skill-2", name: " " },
        ],
        certificates: [
          { id: "cert-1", name: " AWS SAA ", date: "sept 2023", url: "aws.amazon.com/cert" },
          { id: "cert-2", name: " " },
        ],
      })
    );

    expect(normalized.basics).toMatchObject({
      name: "Jane Doe",
      url: "https://janedoe.dev/portfolio",
      summary: "Built products at scale.",
      location: { city: "New York", countryCode: "US" },
    });
    expect(normalized.work).toEqual([
      expect.objectContaining({
        id: "work-1",
        name: "Acme Corp",
        position: "Senior Engineer",
        startDate: "Jan 2021",
        endDate: "Present",
        url: "https://www.acme.com/careers",
        highlights: [{ id: "h1", text: "Led launch" }],
      }),
    ]);
    expect(normalized.projects).toEqual([
      expect.objectContaining({
        id: "project-1",
        name: "Portfolio",
        url: "https://github.com/jane/portfolio",
        highlights: [{ id: "h4", text: "Shipped it" }],
      }),
    ]);
    expect(normalized.skills).toEqual([
      expect.objectContaining({ name: "TypeScript", keywords: ["testing"] }),
    ]);
    expect(normalized.certificates).toEqual([
      expect.objectContaining({
        name: "AWS SAA",
        date: "Sep 2023",
        url: "https://aws.amazon.com/cert",
      }),
    ]);
  });

  it("gives plain-string bullets an id and keeps the ids bullets already have", () => {
    const normalized = normalizeResume({
      ...createResume(),
      work: [
        {
          id: "work-1",
          name: "Acme",
          position: "Engineer",
          highlights: ["Saved before bullets had ids", { id: "kept", text: "Has an id" }],
        },
      ],
    } as unknown as ResumeSchema);

    const [legacy, kept] = normalized.work?.[0]?.highlights ?? [];
    expect(legacy).toEqual({ id: expect.any(String), text: "Saved before bullets had ids" });
    expect(legacy?.id).not.toBe("");
    expect(kept).toEqual({ id: "kept", text: "Has an id" });
    expect(normalizeResume(normalized)).toEqual(normalized);
  });
});

describe("validateResumeForExport", () => {
  it("rejects resumes without a name", () => {
    const result = validateResumeForExport(
      createResume({
        basics: { summary: "Experienced engineer" },
      })
    );

    expect(result.ok).toBe(false);
    expect(result.message).toBe("Add your name before exporting.");
  });

  it("rejects resumes with only a name and no substantive content", () => {
    const result = validateResumeForExport(
      createResume({
        basics: { name: "Jane Doe" },
      })
    );

    expect(result.ok).toBe(false);
    expect(result.message).toBe("Add a summary or at least one entry before exporting.");
  });

  it("accepts a resume once normalization leaves exportable content", () => {
    const result = validateResumeForExport(
      createResume({
        basics: { name: "  Jane Doe " },
        projects: [{ id: "project-1", name: " Portfolio ", url: "janedoe.dev" }],
      })
    );

    expect(result.ok).toBe(true);
    expect(result.normalizedResume.basics.name).toBe("Jane Doe");
    expect(result.normalizedResume.projects?.[0]).toMatchObject({
      name: "Portfolio",
      url: "https://janedoe.dev",
    });
  });

  it("accepts resumes that only have supplemental schema-backed sections", () => {
    const result = validateResumeForExport(
      createResume({
        basics: { name: "Jane Doe" },
        volunteer: [{ id: "vol-1", organization: "Code Club", position: "Mentor" }],
        languages: [{ id: "lang-1", language: "English", fluency: "Native" }],
      })
    );

    expect(result.ok).toBe(true);
    expect(result.normalizedResume.volunteer?.[0]).toMatchObject({
      organization: "Code Club",
      position: "Mentor",
    });
    expect(result.normalizedResume.languages?.[0]).toMatchObject({
      language: "English",
      fluency: "Native",
    });
  });

  it("uses a dedicated export error type", () => {
    const error = new ResumeExportValidationError("Nope");

    expect(error.name).toBe("ResumeExportValidationError");
    expect(error.message).toBe("Nope");
  });
});
