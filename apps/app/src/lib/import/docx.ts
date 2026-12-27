import { isSectionHeading } from "@tailory/core/parser";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";

import { findHeadings, type StyledLine } from "./headings";
import { MAX_EXTRACTED_TEXT_LENGTH } from "./limits";

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" };

const decode = (text: string) =>
  text.replace(/&(amp|lt|gt|quot|#39);/g, (_, name: string) => ENTITIES[name] ?? "");

/** A link shown as its name, such as "LinkedIn": its address is what the resume needs. */
const LINK_NAME_RE = /^(e-?mail|linkedin|github|gitlab|portfolio|website|blog)$/i;

/**
 * Writes the HTML mammoth makes of a Word file as the text the resume parser reads: a line for
 * each paragraph, "# " before a section heading, "• " before a list item, a blank line above a
 * heading and for an empty paragraph, and "\f" where a cell of a table starts a column with
 * headings of its own. A tab, which sets two things apart on one line, becomes " | ".
 */
function htmlToText(html: string): string {
  const lines: StyledLine[] = [];
  /** Where the open table cells start. */
  const cells: number[] = [];
  let length = 0;
  let line = "";
  let href = "";
  let linkStart = 0;
  let tagStyle = "";
  let bold = "";
  let isBold = false;
  let isHeading = false;
  let afterHeading = false;

  const end = () => {
    const text = line.trim().replace(/:\t+/g, ": ").replace(/\t+/g, " | ");
    if (text && text !== "•") {
      const isAllBold = bold.replace(/\s/g, "") === line.replace(/\s/g, "");
      const item = text.startsWith("• ");
      lines.push({ text, style: `${tagStyle} ${isAllBold ? "bold" : ""}`, item });
      afterHeading = isHeading;
    }
    line = "";
    bold = "";
  };

  for (const [token] of html.matchAll(/<[^>]*>|[^<]+/g)) {
    if (!token.startsWith("<")) {
      length += token.length;
      if (length > MAX_EXTRACTED_TEXT_LENGTH) {
        throw new Error(
          "This DOCX contains too much text to process safely. Please upload a shorter resume."
        );
      }
      line += decode(token);
      if (isBold) bold += decode(token);
      continue;
    }

    const [, closing, tag = ""] = /^<(\/?)([a-z0-9]+)/.exec(token) ?? [];
    const heading = /^h[1-6]$/.test(tag);

    if (tag === "a" && !closing) {
      href = decode(/href="([^"]*)"/.exec(token)?.[1] ?? "");
      linkStart = line.length;
    } else if (tag === "a") {
      const name = line.slice(linkStart).trim();
      if (/^(https?:|mailto:)/i.test(href) && LINK_NAME_RE.test(name)) {
        line = `${line.slice(0, linkStart)}${name} ${href.replace(/^mailto:/i, "")}`;
      }
    } else if (tag === "strong") {
      isBold = !closing;
    } else if (tag === "br") {
      // A line broken by hand inside a list item is still that item.
      if (tagStyle === "li") line += " ";
      else end();
    } else if (tag === "td" && !closing) {
      cells.push(lines.length);
    } else if (tag === "td") {
      const start = cells.pop() ?? 0;
      const isColumn = lines.slice(start).some(({ text }) => isSectionHeading(text));
      if (isColumn) lines.splice(start, 0, { text: "\f", style: "" });
    } else if (tag === "p" || tag === "li" || heading) {
      // An empty paragraph is the space someone left between two entries.
      if (closing && tag === "p" && !line.trim()) lines.push({ text: "", style: "" });
      end();
      tagStyle = closing ? "" : tag;
      if (heading) {
        isHeading = !closing;
        // A heading under a heading, such as a company under a role, stays with it.
        if (!closing && !afterHeading) lines.push({ text: "", style: "" });
      }
      if (tag === "li" && !closing) line = "• ";
    }
  }
  end();

  const headings = findHeadings(lines.filter(({ text }) => text));
  return lines
    .map((line) => (headings.has(line) ? `# ${line.text}` : line.text))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

interface MammothModule {
  convertToHtml: (
    input: { arrayBuffer: ArrayBuffer },
    options: { ignoreEmptyParagraphs: boolean }
  ) => Promise<{ value: string }>;
}

let mammothPromise: Promise<MammothModule> | null = null;

async function getMammoth(): Promise<MammothModule> {
  if (!mammothPromise) {
    mammothPromise = import("mammoth").then((mod) => {
      return ((mod as unknown as { default?: MammothModule }).default ?? mod) as MammothModule;
    });
  }
  return mammothPromise;
}

const DOCUMENT = "word/document.xml";

/**
 * Word saves each text box twice, once for older programs, and mammoth reads only that copy. Other
 * programs leave it out, so this adds it where it is missing.
 */
function copyTextBoxes(file: ArrayBuffer): ArrayBuffer {
  const bytes = new Uint8Array(file);
  const part = unzipSync(bytes, { filter: ({ name }) => name === DOCUMENT })[DOCUMENT];
  if (!part) return file;
  const [CLOSE, BOX, BOX_END] = ["</mc:AlternateContent>", "<w:txbxContent", "</w:txbxContent>"];
  const document = strFromU8(part);
  const copied = document
    .split(CLOSE)
    .map((block, index, { length }) => {
      const content = block.slice(block.lastIndexOf("<mc:AlternateContent"));
      if (index === length - 1 || content.includes("<mc:Fallback")) return block;
      const boxes = content.split(BOX_END).flatMap((text) => {
        const start = text.lastIndexOf(BOX);
        return start < 0 ? [] : [text.slice(start) + BOX_END];
      });
      return `${block}<mc:Fallback><w:pict>${boxes.join("")}</w:pict></mc:Fallback>`;
    })
    .join(CLOSE);
  if (copied === document) return file;
  return zipSync({ ...unzipSync(bytes), [DOCUMENT]: strToU8(copied) }, { level: 0 }).buffer;
}

/**
 * Extract the text of a DOCX file, keeping its structure.
 * Assumes the file has already been validated by validateUploadFile(), which rejects legacy .doc.
 */
export async function extractTextFromDOCX(file: File): Promise<string> {
  const mammoth = await getMammoth();
  const result = await file
    .arrayBuffer()
    .then((content) =>
      mammoth.convertToHtml(
        { arrayBuffer: copyTextBoxes(content) },
        { ignoreEmptyParagraphs: false }
      )
    )
    .catch((error: unknown) => {
      throw new Error(
        "This Word file looks damaged and couldn't be opened. Save it again as .docx, or try a PDF or JSON file.",
        { cause: error }
      );
    });
  const extractedText = htmlToText(result.value);

  if (!extractedText) {
    throw new Error(
      "No text could be extracted from this DOCX file. Try another DOCX, or a PDF or JSON file."
    );
  }

  return extractedText;
}
