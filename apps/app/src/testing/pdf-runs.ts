import type { TextRun } from "../lib/pdf-marks";

/** Reads the text runs of a PDF with pdf.js, as the page does in the browser. */
export const readRuns = async (pdf: Uint8Array) => {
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
