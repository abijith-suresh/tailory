// Draws a PDF's pages with pdf.js and reads where each run of text sits on them, so that marks,
// tints and clicks land on the exact lines the PDF prints. pdf.js loads only on the screens that
// draw a PDF.

import { decodeBase64, loadPdfJs } from "./pdf";
import type { TextRun } from "./pdf-marks";

export type DrawnPage = {
  /** From 1. */
  number: number;
  canvas: HTMLCanvasElement;
  /** Page size in points. */
  width: number;
  height: number;
  /** Every run of text, positioned as fractions of the page. */
  runs: TextRun[];
  /** The same for two pages that look the same. */
  look: string;
};

type TextItem = {
  str: string;
  transform: number[];
  width: number;
  height: number;
  hasEOL?: boolean;
};

/**
 * Draws every page of `pdf` to its own canvas, `pixels` wide, and reads its text runs. A page that
 * prints as it did in `before` is given back as it was, undrawn. Null when `stale` says nobody wants
 * the pages any more.
 */
export const drawPdf = async (
  pdf: string,
  pixels: number,
  before: readonly DrawnPage[] = [],
  stale: () => boolean = () => false
): Promise<DrawnPage[] | null> => {
  const { module, worker } = await loadPdfJs();
  const task = module.getDocument({ data: decodeBase64(pdf), worker });
  try {
    const document = await task.promise;
    const pages: DrawnPage[] = [];
    for (let number = 1; number <= document.numPages; number++) {
      if (stale()) return null;
      const page = await document.getPage(number);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: pixels / base.width });
      const content = await page.getTextContent();
      const runs: TextRun[] = [];
      for (const item of content.items as TextItem[]) {
        if (typeof item.str !== "string" || !item.str) continue;
        const [, , , , x = 0, baseline = 0] = item.transform;
        const size = item.height || Math.abs(item.transform[3] ?? 0);
        // Text sits on its baseline; Roboto's ascender is about 0.93 of the size, its descender 0.24.
        const top = base.height - baseline - size * 0.93;
        runs.push({
          page: number - 1,
          text: item.str,
          left: x / base.width,
          top: top / base.height,
          width: item.width / base.width,
          height: (size * 1.17) / base.height,
        });
      }
      // What is drawn besides the text: its colours, underlines and rules.
      const { fnArray, argsArray } = await page.getOperatorList();
      const { setFillRGBColor, setStrokeRGBColor, constructPath } = module.OPS;
      const drawn = argsArray.filter((_, at) =>
        [setFillRGBColor, setStrokeRGBColor, constructPath].includes(fnArray[at] as number)
      );
      const look = JSON.stringify([viewport.width, viewport.height, runs, drawn]);
      const same = before[number - 1];
      if (same?.look === look) {
        pages.push(same);
        continue;
      }
      const canvas = window.document.createElement("canvas");
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      await page.render({ canvas, viewport }).promise;
      pages.push({ number, canvas, width: base.width, height: base.height, runs, look });
    }
    return stale() ? null : pages;
  } finally {
    await task.destroy();
  }
};
