import { EMPTY_RESUME, normalizeResume, type ResumeSchema } from "@tailory/core";
import { describe, expect, it } from "vitest";

import { renderPdf } from "../server/render";
import {
  boxesFor,
  findText,
  indexRuns,
  placeLine,
  placePoint,
  type TextRun,
  textLeft,
} from "./pdf-marks";

const run = (text: string, page: number, top: number, left = 0.1, width = 0.5): TextRun => ({
  page,
  text,
  left,
  top,
  width,
  height: 0.015,
});

describe("finding text in a PDF's runs", () => {
  it("finds a line that wraps over runs, whatever the spaces between them", () => {
    const index = indexRuns([
      run("• ", 0, 0.1, 0.08, 0.01),
      run("Lead the six-person web platform team behind", 0, 0.1),
      run("the checkout and account apps.", 0, 0.12),
      run("Next line", 0, 0.14),
    ]);
    const found = findText(
      index,
      "Lead the six-person web platform team behind the checkout and account apps."
    );
    expect(found).not.toBeNull();
    const boxes = boxesFor(index, found?.from ?? 0, found?.to ?? 0);
    expect(boxes.map((box) => box.top)).toEqual([0.1, 0.12]);
  });

  it("measures part of a run in proportion to its characters", () => {
    const index = indexRuns([run("abcdefghij", 0, 0.2, 0, 1)]);
    const found = findText(index, "cde");
    const [box] = boxesFor(index, found?.from ?? 0, found?.to ?? 0);
    expect(box?.left).toBeCloseTo(0.2);
    expect(box?.width).toBeCloseTo(0.3);
  });

  it("matches a title only where a run starts, and headings in capitals", () => {
    const index = indexRuns([
      run("Senior frontend engineer", 0, 0.1),
      run("Frontend engineer", 0, 0.3),
    ]);
    expect(findText(index, "Frontend engineer", { start: true })?.from).toBe(
      "Seniorfrontendengineer".length
    );
    expect(findText(indexRuns([run("EXPERIENCE", 0, 0.1)]), "Experience")).not.toBeNull();
  });

  it("places a cut mark just after or just before its anchor, on the right page", () => {
    const index = indexRuns([run("First", 0, 0.9), run("Second", 1, 0.1)]);
    expect(placePoint(index, { text: "First", edge: "after", start: false })).toEqual({
      kind: "point",
      page: 0,
      top: 0.915,
    });
    expect(placePoint(index, { text: "Second", edge: "before", start: false })).toEqual({
      kind: "point",
      page: 1,
      top: 0.1,
    });
    expect(placeLine(index, "Not on the page")).toBeNull();
    expect(textLeft([run("a", 0, 0, 0.3), run(" ", 0, 0, 0.01), run("b", 1, 0, 0.12)])).toBe(0.12);
  });
});

describe("marks on a printed resume", () => {
  const LONG =
    "Cut the checkout bundle by 38% and median interaction latency from 210 ms to 90 ms by moving to route-level code splitting.";

  /** Reads the text runs of a PDF with pdf.js, as the page does in the browser. */
  const readRuns = async (pdf: Uint8Array) => {
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const task = pdfjs.getDocument({ data: pdf });
    const document = await task.promise;
    const runs: TextRun[] = [];
    for (let number = 1; number <= document.numPages; number++) {
      const page = await document.getPage(number);
      const { width, height } = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      for (const item of content.items as {
        str: string;
        transform: number[];
        width: number;
        height: number;
      }[]) {
        if (!item.str) continue;
        const [, , , , x = 0, baseline = 0] = item.transform;
        runs.push({
          page: number - 1,
          text: item.str,
          left: x / width,
          top: (height - baseline - item.height * 0.93) / height,
          width: item.width / width,
          height: (item.height * 1.17) / height,
        });
      }
    }
    await task.destroy();
    return runs;
  };

  it("finds a wrapped bullet on the lines it prints on, in order", async () => {
    const profile = normalizeResume({
      ...structuredClone(EMPTY_RESUME),
      basics: { ...structuredClone(EMPTY_RESUME).basics, name: "Maya Fernandes" },
      work: [
        {
          id: "",
          name: "Cartwheel",
          position: "Senior frontend engineer",
          startDate: "2022-03",
          highlights: [
            { id: "", text: "Introduced visual regression testing with Playwright." },
            { id: "", text: LONG },
          ],
        },
      ],
    } as ResumeSchema);
    const runs = await readRuns(await renderPdf(profile, null));
    const index = indexRuns(runs);

    const line = placeLine(index, LONG);
    expect(line?.kind).toBe("line");
    const boxes = line?.kind === "line" ? line.boxes : [];
    // A long bullet wraps onto a second line, just under the first.
    expect(boxes).toHaveLength(2);
    expect(boxes[1]?.top).toBeGreaterThan(boxes[0]?.top ?? 1);
    expect((boxes[1]?.top ?? 0) - (boxes[0]?.top ?? 0)).toBeLessThan(0.03);

    // The bullet before it ends just above where it starts.
    const point = placePoint(index, {
      text: "Introduced visual regression testing with Playwright.",
      edge: "after",
      start: false,
    });
    expect(point?.kind).toBe("point");
    const after = point?.kind === "point" ? point.top : 0;
    expect(Math.abs(after - (boxes[0]?.top ?? 0))).toBeLessThan(0.01);

    // The entry's title starts a run of its own.
    expect(placePoint(index, { text: "Cartwheel", edge: "after", start: true })).not.toBeNull();
  });
});
