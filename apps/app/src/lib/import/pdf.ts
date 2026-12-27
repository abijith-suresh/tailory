import type { PDFPageProxy } from "pdfjs-dist";
import { loadPdfJs } from "../pdf";
import { MAX_EXTRACTED_TEXT_LENGTH } from "./limits";
import { layOutText, type PdfPage } from "./pdf-layout";

export const MAX_PDF_PAGES = 20;
export const MAX_PDF_TEXT_ITEMS = 10_000;

/** Programs that break words at the end of a line. Browsers, Word and Google Docs don't. */
const HYPHENATES_RE = /tex|dvipdf|indesign/i;

type Matrix = [number, number, number, number, number, number];

const multiply = (a: Matrix, b: Matrix): Matrix => [
  a[0] * b[0] + a[2] * b[1],
  a[1] * b[0] + a[3] * b[1],
  a[0] * b[2] + a[2] * b[3],
  a[1] * b[2] + a[3] * b[3],
  a[0] * b[4] + a[2] * b[5] + a[4],
  a[1] * b[4] + a[3] * b[5] + a[5],
];

/** The dots a page draws as shapes: about as wide as high, and smaller than a letter. */
async function findDots(page: PDFPageProxy, ops: Record<string, number>): Promise<PdfPage["dots"]> {
  const { fnArray, argsArray } = await page.getOperatorList();
  const dots: PdfPage["dots"] = [];
  const saved: Matrix[] = [];
  let matrix: Matrix = [1, 0, 0, 1, 0, 0];

  for (const [index, op] of fnArray.entries()) {
    const args = argsArray[index];
    if (op === ops.save) saved.push(matrix);
    else if (op === ops.restore) matrix = saved.pop() ?? matrix;
    else if (op === ops.transform) matrix = multiply(matrix, args as Matrix);
    else if (op === ops.constructPath && args?.[2]) {
      const [x0, y0, x1, y1] = args[2] as [number, number, number, number];
      const [a, b, c, d, e, f] = matrix;
      const [width, height] = [Math.abs(a * (x1 - x0)), Math.abs(d * (y1 - y0))];
      const isDot = width > 1 && width < 7 && Math.abs(width - height) < width / 4;
      if (!isDot || b || c) continue;
      dots.push({ x: (a * (x0 + x1)) / 2 + e, y: (d * (y0 + y1)) / 2 + f });
    }
  }
  return dots;
}

async function readPage(page: PDFPageProxy, ops: Record<string, number>): Promise<PdfPage> {
  const { items } = await page.getTextContent();
  if (items.length > MAX_PDF_TEXT_ITEMS) {
    throw new Error(
      "This PDF page contains too much text to process safely. Please upload a simpler PDF."
    );
  }
  const pieces = items.flatMap((item) => {
    if (!("str" in item) || !item.str.trim()) return [];
    const [, , , , x, y] = item.transform as Matrix;
    const { str: text, width, height, fontName: font } = item;
    return [{ text, x, y, width, height: height || 10, font }];
  });
  return { width: page.view[2] ?? 0, pieces, dots: await findDots(page, ops) };
}

/** Why pdf.js couldn't open a file, in words, by the exception it names. */
function openFailure(error: unknown): string {
  const name = error instanceof Error ? error.name : "";
  if (name === "PasswordException") {
    return "This PDF is locked with a password. Remove the password, or export an unlocked copy, and try again.";
  }
  return "This PDF looks damaged and couldn't be opened. Export it again, or try a DOCX or JSON file.";
}

/** Reads the text of a PDF, laid out for the resume parser. See pdf-layout.ts for its marks. */
export async function extractTextFromPDF(file: File): Promise<string> {
  const { module, worker } = await loadPdfJs();
  const arrayBuffer = await file.arrayBuffer();
  const loadingTask = module.getDocument({ data: arrayBuffer, worker });
  let pdf: Awaited<typeof loadingTask.promise> | undefined;

  try {
    pdf = await loadingTask.promise.catch((error: unknown) => {
      throw new Error(openFailure(error), { cause: error });
    });

    if (pdf.numPages > MAX_PDF_PAGES) {
      throw new Error(
        `This PDF has too many pages to process safely. Please upload a file with ${MAX_PDF_PAGES} pages or fewer.`
      );
    }

    const pages: PdfPage[] = [];
    let extractedLength = 0;

    for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
      const page = await pdf.getPage(pageNum);
      try {
        const content = await readPage(page, module.OPS);
        extractedLength += content.pieces.reduce((sum, piece) => sum + piece.text.length, 0);
        if (extractedLength > MAX_EXTRACTED_TEXT_LENGTH) {
          throw new Error(
            "This PDF contains too much text to process safely. Please upload a shorter resume."
          );
        }
        pages.push(content);
      } finally {
        page.cleanup?.();
      }
    }

    const { info } = await pdf.getMetadata();
    const { Producer = "", Creator = "" } = info as Record<string, string | undefined>;
    const extractedText = layOutText(pages, HYPHENATES_RE.test(`${Producer} ${Creator}`));

    if (!extractedText) {
      throw new Error(
        "No selectable text was found in this PDF. It may be a scanned PDF, so try a text-based PDF or DOCX file."
      );
    }

    return extractedText;
  } finally {
    try {
      pdf?.cleanup?.();
    } catch {
      // Cleanup should not replace the useful extraction error.
    }

    try {
      await loadingTask.destroy?.();
    } catch {
      // Cleanup should not replace the useful extraction error.
    }
  }
}
