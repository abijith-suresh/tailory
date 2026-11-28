// Draws a PDF's pages with pdf.js and reads where each run of text sits on them. The Application
// page marks the agent's changes over the canvases by those positions, so the marks sit on the
// exact lines the PDF prints. pdf.js loads only on the screens that draw a PDF.

import { decodeBase64, loadPdfJs } from "./pdf";
import type { TextRun } from "./pdf-marks";

// Pages are drawn at 1.5 times their size in points (918 px wide for Letter), twice that on
// high-density screens, and scaled to the column by CSS. Sharp at any width the layout gives.
const scale = () => 1.5 * Math.min(Math.max(window.devicePixelRatio || 1, 1), 2);

export type DrawnPage = {
  canvas: HTMLCanvasElement;
  /** Page size in points. */
  width: number;
  height: number;
  /** Every run of text, positioned as fractions of the page. */
  runs: TextRun[];
};

type TextItem = {
  str: string;
  transform: number[];
  width: number;
  height: number;
  hasEOL?: boolean;
};

/** Draws every page of `pdf` to its own canvas, and reads its text runs. */
export const drawPdf = async (pdf: string): Promise<DrawnPage[]> => {
  const { module, worker } = await loadPdfJs();
  const task = module.getDocument({ data: decodeBase64(pdf), worker });
  const document = await task.promise;
  try {
    const pages: DrawnPage[] = [];
    for (let number = 1; number <= document.numPages; number++) {
      const page = await document.getPage(number);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: scale() });
      const canvas = window.document.createElement("canvas");
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      await page.render({ canvas, viewport }).promise;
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
      pages.push({ canvas, width: base.width, height: base.height, runs });
    }
    return pages;
  } finally {
    await task.destroy();
  }
};
