import { describe, expect, it } from "vitest";

import { createPageMeasurer } from "../fit/measure.ts";
import { loadTestPdfMake, sampleProfile } from "../test/support.ts";
import { TEMPLATE_IDS } from "../types/template.ts";
import { buildPdfDocument, readBlockAnchor } from "./pdf-document.ts";

const measurePages = createPageMeasurer(loadTestPdfMake);

describe("block anchors", () => {
  it("reads where a block came from", () => {
    expect(readBlockAnchor("block-3")).toBeNull();
    expect(readBlockAnchor("block-0@basics")).toEqual({ section: "basics" });
    expect(readBlockAnchor("block-9@work/job-1")).toEqual({ section: "work", item: "job-1" });
    expect(readBlockAnchor("block-9@work/job-1/line-2")).toEqual({
      section: "work",
      item: "job-1",
      line: "line-2",
    });
  });

  it.each(TEMPLATE_IDS)("marks the header, each section and each entry in %s", async (template) => {
    const profile = sampleProfile();
    const layout = await measurePages(buildPdfDocument(profile, template));
    const anchors = layout.blocks.map((block) => readBlockAnchor(block.id));

    expect(anchors[0]).toEqual({ section: "basics" });
    for (const job of profile.work ?? []) {
      expect(anchors).toContainEqual({ section: "work", item: job.id });
      for (const { id } of job.highlights ?? []) {
        expect(anchors).toContainEqual({ section: "work", item: job.id, line: id });
      }
    }
    expect(anchors).toContainEqual({ section: "work" });
    // Blocks come in reading order, so tops only go down within a page.
    for (let i = 1; i < layout.blocks.length; i++) {
      const [before, after] = [layout.blocks[i - 1], layout.blocks[i]];
      if (before && after && before.page === after.page) {
        expect(after.top).toBeGreaterThanOrEqual(before.top);
      }
    }
    // No mark is left on the nodes for pdfmake to see.
    expect(JSON.stringify(buildPdfDocument(profile, template).content)).not.toContain('"anchor"');
  });
});
