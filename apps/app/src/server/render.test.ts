import { inflateSync } from "node:zlib";
import {
  buildPdfDocument,
  createPageMeasurer,
  EMPTY_RESUME,
  type FitResult,
  normalizeResume,
  parseJsonResumeDocument,
  RESUME_SECTION_KEYS,
  ResumeExportValidationError,
  TEMPLATE_IDS,
} from "@tailory/core";
import {
  countPdfPages,
  longResume,
  sampleApplication,
  sampleProfile,
  veryLongResume,
} from "@tailory/core/testing/support";
import { describe, expect, it } from "vitest";

import {
  describeFit,
  fitApplicationResult,
  fitProfileResult,
  loadPdfMake,
  printProfilePreview,
  renderJsonResume,
  renderPdf,
} from "./render";

/** A stream of a PDF as text, or "" for one that isn't deflated. */
const inflate = (body: string) => {
  try {
    return inflateSync(Buffer.from(body, "latin1")).toString("latin1");
  } catch {
    return "";
  }
};

const modern = (overrides: Parameters<typeof sampleApplication>[0] = {}) =>
  sampleApplication({ templateId: "modern", ...overrides });

describe("fitApplicationResult", () => {
  it("reports the page count the printed PDF has", async () => {
    for (const [profile, pageTarget, autoFit] of [
      [sampleProfile(), 1, true],
      [longResume(), null, true],
      [longResume(), 2, true],
      [longResume(), 1, true],
      [longResume(), 1, false],
      [veryLongResume(), 1, true],
    ] as const) {
      const application = modern({ pageTarget, autoFit });
      const fitted = await fitApplicationResult(profile, application);
      const pdf = await renderPdf(profile, application);
      expect(countPdfPages(pdf)).toBe(fitted.page.pagesNeeded);
    }
  });

  it("says a short resume fits", async () => {
    const fitted = await fitApplicationResult(sampleProfile(), modern({ pageTarget: 1 }));
    expect(fitted.page).toEqual({
      pagesNeeded: 1,
      pageTarget: 1,
      fits: true,
      tightened: false,
      linesOver: 0,
      lastPageFill: expect.any(Number),
      density: { level: 0, bodyPt: 10, marginMm: 15.9 },
      message: "1 page, fits",
    });
    expect(fitted.page.lastPageFill).toBeGreaterThan(0);
    expect(fitted.page.lastPageFill).toBeLessThan(1);
  });

  it("reports how far a resume too long for its target runs over", async () => {
    const fitted = await fitApplicationResult(veryLongResume(), modern({ pageTarget: 1 }));
    expect(fitted.page.fits).toBe(false);
    expect(fitted.page.pagesNeeded).toBeGreaterThan(1);
    expect(fitted.page.linesOver).toBeGreaterThan(0);
    expect(fitted.page.message).toBe(
      `about ${fitted.page.linesOver} lines over 1 page at the tightest; leave some lines out`
    );
    // Past the floor it reports the overflow rather than shrink further.
    expect(fitted.page.density).toMatchObject({ level: 1 });
    expect(fitted.page.density.bodyPt).toBeGreaterThanOrEqual(9.5);
    expect(fitted.page.density.marginMm).toBeGreaterThanOrEqual(10);
  });

  it("tightens to meet the target only when allowed", async () => {
    const off = await fitApplicationResult(longResume(), modern({ autoFit: false }));
    expect(off.page).toMatchObject({ pagesNeeded: 2, fits: false, tightened: false });
    expect(off.page.message).toMatch(/^about \d+ lines? over 1 page; tightening is off$/);

    const on = await fitApplicationResult(longResume(), modern({ autoFit: true }));
    expect(on.page).toMatchObject({ pagesNeeded: 1, fits: true, tightened: true, linesOver: 0 });
    expect(on.page.density.level).toBeGreaterThan(0);
    expect(on.page.density.level).toBeLessThan(1);
    expect(on.page.message).toBe("1 page, fits with tighter spacing");
    expect(on.fit.stepIndex).toBeGreaterThan(0);
    expect(countPdfPages(await renderPdf(longResume(), modern({ autoFit: true })))).toBe(1);
  });

  it("prints the application's resume, not the whole profile", async () => {
    const application = modern({ excluded: ["work-b"] });
    const fitted = await fitApplicationResult(sampleProfile(), application);
    expect(fitted.resume.work?.map((entry) => entry.id)).toEqual(["work-a"]);
    expect(fitted.template).toBe("modern");
  });
});

describe("fitProfileResult", () => {
  it("counts the pages in the profile's own section order, which moves where they break", async () => {
    const profile = veryLongResume();
    const [first] = profile.work ?? [];
    if (first) first.summary = "One line\n".repeat(6);
    profile.sectionOrder = ["education", "skills", "summary", "work"];
    const ordered = normalizeResume(profile);
    const { page } = await fitProfileResult(ordered);
    expect(page.pagesNeeded).toBe(countPdfPages(await renderPdf(ordered, null)));
  });

  it("counts pages without a target", async () => {
    const fitted = await fitProfileResult(longResume());
    expect(fitted.page).toMatchObject({ pagesNeeded: 2, pageTarget: null, fits: true });
    expect(fitted.page.message).toBe("2 pages");
    expect(countPdfPages(await renderPdf(longResume(), null))).toBe(2);
  });

  it("fits to a target the caller gives", async () => {
    const fitted = await fitProfileResult(longResume(), { pageTarget: 1, autoFit: true });
    expect(fitted.page).toMatchObject({ pagesNeeded: 1, tightened: true });
    const pdf = await renderPdf(longResume(), null, { pageTarget: 1, autoFit: true });
    expect(countPdfPages(pdf)).toBe(1);
  });
});

describe("describeFit", () => {
  const result = (overrides: Partial<FitResult>) =>
    ({ status: "over", pagesNeeded: 2, pageTarget: 1, linesOver: 1, ...overrides }) as FitResult;

  it("names one line and one page in the singular", () => {
    expect(describeFit(result({}), true)).toBe(
      "about 1 line over 1 page at the tightest; leave some lines out"
    );
    expect(describeFit(result({ status: "none", pagesNeeded: 1 }), true)).toBe("1 page");
  });

  it("counts past a target of several pages", () => {
    expect(describeFit(result({ pagesNeeded: 3, pageTarget: 2, linesOver: 12 }), false)).toBe(
      "about 12 lines over 2 pages; tightening is off"
    );
  });
});

describe("renderPdf", () => {
  it("prints a PDF", async () => {
    const pdf = await renderPdf(sampleProfile(), modern());
    expect(new TextDecoder().decode(pdf.subarray(0, 5))).toBe("%PDF-");
  });

  // A reader that takes one glyph for one letter reads "fnance" where "fi" prints as one.
  it.each(TEMPLATE_IDS)("prints a glyph for each letter in %s", async (template) => {
    const words = "First-rate finance officer: efficient workflow, offline staff";
    const profile = parseJsonResumeDocument({
      basics: { name: "Fifi Offley", label: words, summary: words, url: "https://fifi.example" },
      work: [{ name: words, position: words, highlights: [words] }],
    });
    const pdf = Buffer.from(await renderPdf(profile, null, { template })).toString("latin1");
    const maps = [...pdf.matchAll(/stream\r?\n(.*?)\r?\nendstream/gs)]
      .map(([, body = ""]) => inflate(body))
      .filter((text) => text.includes("beginbfrange"));
    expect(maps.length).toBeGreaterThan(0);
    for (const map of maps) expect(map).not.toMatch(/<[0-9a-f]{4} [0-9a-f]{4}/i);
  });

  it("refuses a resume with nothing to print", async () => {
    await expect(renderPdf(structuredClone(EMPTY_RESUME), null)).rejects.toBeInstanceOf(
      ResumeExportValidationError
    );
  });

  it("loads pdfmake once", async () => {
    expect(await loadPdfMake()).toBe(await loadPdfMake());
  });
});

describe("renderJsonResume", () => {
  it("exports the application's resume", () => {
    const document = renderJsonResume(sampleProfile(), modern({ excluded: ["bullet-a1"] }));
    expect(document.work).toEqual([
      expect.objectContaining({ name: "Fieldnote", highlights: ["Built the design system"] }),
      expect.objectContaining({ name: "Northwind" }),
    ]);
  });

  it("exports the whole profile without an application", () => {
    const document = renderJsonResume(sampleProfile(), null);
    expect((document.basics as { name: string }).name).toBe("Jane Doe");
    expect(document.work).toHaveLength(2);
  });
});

describe("printProfilePreview", () => {
  it("prints the profile with where its header, sections and entries start", async () => {
    const profile = sampleProfile();
    const printed = await printProfilePreview(profile);
    if (!printed) throw new Error("nothing printed");
    expect(countPdfPages(Buffer.from(printed.pdf, "base64"))).toBe(printed.pages);
    expect(printed.blocks[0]).toMatchObject({ page: 1, section: "basics" });
    for (const job of profile.work ?? []) {
      expect(printed.blocks.some((block) => block.item === job.id)).toBe(true);
    }
    expect(printed.margins).toHaveLength(4);
  });

  it("says which lines are an entry's bullets and lists, and what shares a line", async () => {
    const printed = await printProfilePreview({
      ...sampleProfile(),
      education: [{ id: "uni", institution: "Leeds", score: "3.8", courses: ["Algebra"] }],
      projects: [
        {
          id: "ledger",
          name: "Ledger",
          keywords: ["Rust"],
          highlights: [{ id: "h", text: "Fast" }],
        },
      ],
      skills: [
        { id: "web", name: "Web", keywords: ["CSS"] },
        { id: "none", name: "" },
      ],
      languages: [{ id: "pt", language: "Portuguese", fluency: "Native" }],
      interests: [],
    });
    const lines = printed?.blocks.flatMap(({ item, line }) => (line ? [[item, line]] : []));
    expect(lines).toEqual(
      expect.arrayContaining([
        ["uni", "uni:courses"],
        ["ledger", "ledger:keywords"],
        ["ledger", "h"],
      ])
    );
    expect(printed?.inline).toEqual([
      { section: "skills", item: "web", text: "Web: CSS" },
      { section: "languages", item: "pt", text: "Portuguese (Native)" },
    ]);
  });

  it("prints sections in the profile's own order", async () => {
    const profile = { ...sampleProfile(), sectionOrder: ["skills" as const, "work" as const] };
    const printed = await printProfilePreview(profile);
    const sections = [...new Set(printed?.blocks.map((block) => block.section))];
    expect(sections.indexOf("skills")).toBeLessThan(sections.indexOf("work"));
  });

  it("gives nothing for a profile without a name", async () => {
    expect(await printProfilePreview(structuredClone(EMPTY_RESUME))).toBeNull();
  });

  it("prints the header as soon as the profile has a name, before it could be exported", async () => {
    const profile = structuredClone(EMPTY_RESUME);
    profile.basics = { ...profile.basics, name: "Ada Lovelace", email: "ada@example.com" };
    const printed = await printProfilePreview(profile);
    if (!printed) throw new Error("nothing printed");
    expect(printed.pages).toBe(1);
    expect(printed.blocks[0]).toMatchObject({ page: 1, section: "basics" });
  });
});

describe("the gap above a section heading", () => {
  it.each(TEMPLATE_IDS)("is the same whatever stands above it in %s", async (template) => {
    const resume = parseJsonResumeDocument({
      basics: { name: "A" },
      work: [{ name: "Co", position: "Lead" }],
      projects: [{ name: "P", roles: ["Lead"] }],
      education: [{ institution: "U", studyType: "BA" }],
      certificates: [{ name: "C", issuer: "I" }],
      skills: [{ name: "S" }],
    });
    const doc = buildPdfDocument(resume, template, { sectionOrder: RESUME_SECTION_KEYS });
    const { blocks } = await createPageMeasurer(loadPdfMake)(doc);
    const tops = ["work", "projects", "education", "certificates", "skills"].map(
      (section) => blocks.find(({ id }) => id.endsWith(`@${section}`))?.top ?? Number.NaN
    );
    // Each of these sections holds a name and the line under it, so the headings stand equally far apart.
    const steps = tops.slice(1).map((top, index) => top - (tops[index] ?? Number.NaN));
    for (const step of steps) expect(Math.abs(step - (steps[0] ?? 0))).toBeLessThan(1);
  });
});

describe("the last page of a PDF", () => {
  const lines = (count: number) => Array.from({ length: count }, (_, index) => `Point ${index}`);
  const endings = {
    summary: (count: number) => ({ basics: { name: "A", summary: lines(count).join("\n") } }),
    work: (count: number) => ({ work: [{ name: "Co", highlights: lines(count) }] }),
    skills: (count: number) => ({
      work: [{ name: "Co", highlights: lines(count) }],
      skills: [{ name: "Tools", keywords: ["a"] }],
    }),
    project: (count: number) => ({
      projects: [{ name: "P", url: "https://p.example", highlights: lines(count) }],
    }),
  };

  // Every length from under a page to over one, so that one of them fills the page.
  it.each(TEMPLATE_IDS)(
    "has text on it in %s",
    async (template) => {
      const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
      for (const [ending, resume] of Object.entries(endings)) {
        for (let count = 30; count <= 52; count++) {
          const profile = parseJsonResumeDocument({ basics: { name: "A" }, ...resume(count) });
          const pdf = await renderPdf(profile, null, { template });
          const document = await pdfjs.getDocument({ data: pdf }).promise;
          const last = await document.getPage(document.numPages);
          const { items } = await last.getTextContent();
          expect(items.length, `${ending} of ${count} lines`).toBeGreaterThan(0);
        }
      }
    },
    60_000
  );
});
