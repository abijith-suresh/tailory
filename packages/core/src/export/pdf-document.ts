import type { Content, Node, StyleDictionary, TDocumentDefinitions } from "pdfmake/interfaces";
import { applyFitStep, type FitStep, UNTIGHTENED } from "../fit/steps.ts";
import { loadPdfTemplateRenderer } from "../templates/registry.ts";
import type { ResumeSectionKey } from "../types/application.ts";
import type { ResumeSchema } from "../types/resume.ts";
import type { TemplateId } from "../types/template.ts";

export interface PdfDocumentOptions {
  accentColor?: string;
  /** How far to tighten. Defaults to the template as designed. */
  fitStep?: FitStep;
  /** An application's section order. Without one, sections print in the template's order. */
  sectionOrder?: readonly ResumeSectionKey[];
}

/**
 * The id pdfmake reports a block by. A block that prints part of the resume carries where it
 * came from after an `@`: `basics`, a section key, `section/itemId` for one entry, or
 * `section/itemId/lineId` for one line under it.
 */
export const blockId = (index: number, anchor?: string) =>
  anchor ? `block-${index}@${anchor}` : `block-${index}`;

/** What part of the resume a block prints, read from its id. */
export interface BlockAnchor {
  /** `basics` or a section key. */
  section: string;
  /** The entry's id, for a block inside one entry. */
  item?: string;
  /** The line's id, for a bullet or a list such as an entry's courses. */
  line?: string;
}

/** The part of the resume a block id names, or null for a block that names none. */
export function readBlockAnchor(id: string): BlockAnchor | null {
  const at = id.indexOf("@");
  if (at < 0) return null;
  const [section = "", item, line] = id.slice(at + 1).split("/");
  return { section, ...(item && { item }), ...(line && { line }) };
}

/**
 * Names every block of the page in reading order: each line of text, row and rule a stack holds.
 * The parts of a row are not blocks; the row is. A node's `anchor` mark (see pdf-renderer) goes
 * into the ids of its blocks and comes off the node.
 */
function nameBlocks(content: Content, next: { index: number }, anchor?: string): Content {
  if (Array.isArray(content)) return content.map((item) => nameBlocks(item, next, anchor));
  if (typeof content !== "object" || content === null) return content;

  const { anchor: own, ...node } = content as unknown as Record<string, unknown>;
  const here = typeof own === "string" ? own : anchor;
  if (Array.isArray(node.stack)) {
    return { ...node, stack: nameBlocks(node.stack as Content, next, here) } as unknown as Content;
  }
  return { ...node, id: blockId(next.index++, here) } as unknown as Content;
}

/**
 * The content without the space and the rule under its last line. pdfmake opens a page for them
 * when that line fills one, and the page prints blank. Null when nothing is left.
 */
function endAtLastLine(content: Content, styles: StyleDictionary): Content | null {
  if (Array.isArray(content)) {
    for (let index = content.length - 1; index >= 0; index--) {
      const last = endAtLastLine(content[index] as Content, styles);
      if (last !== null) return [...content.slice(0, index), last];
    }
    return null;
  }
  const node = content as unknown as {
    stack?: Content[];
    canvas?: unknown;
    style?: string;
    margin?: number[];
  };
  if (node.canvas) return null;
  const stack = node.stack && endAtLastLine(node.stack, styles);
  if (stack === null) return null;
  const margin = node.margin ?? (styles[node.style ?? ""]?.margin as number[] | undefined);
  return {
    ...node,
    ...(stack && { stack }),
    ...(margin && { margin: [margin[0], margin[1], margin[2], 0] }),
  } as unknown as Content;
}

/**
 * Keeps a section heading, and an entry's name, on the same page as what is under them. Those
 * blocks carry `headlineLevel: 1`, and one with no other kind of block after it on its page moves
 * to the next page. `headlineLevel: 2` marks the cells of such a row.
 */
export function keepHeadingsWithContent(
  node: Node,
  nodes: {
    getFollowingNodesOnPage: () => Node[];
    getPreviousNodesOnPage: () => Node[];
  }
): boolean {
  if (node.headlineLevel !== 1 || node.stack) return false;
  const headsSomething = nodes
    .getFollowingNodesOnPage()
    .some((next) => !next.headlineLevel && !next.stack);
  // A heading already first on its page has nowhere better to go.
  return !headsSomething && nodes.getPreviousNodesOnPage().length > 0;
}

/**
 * The PDF of a resume as pdfmake describes it. The export prints it, the fit measures it, and the
 * preview draws it, so all three lay out the same page.
 */
export function buildPdfDocument(
  resume: ResumeSchema,
  template: TemplateId,
  options: PdfDocumentOptions = {}
): TDocumentDefinitions {
  const step = options.fitStep ?? UNTIGHTENED;
  const doc = loadPdfTemplateRenderer(template)(resume, {
    accentColor: options.accentColor,
    sectionOrder: options.sectionOrder,
    marginScale: step.margin,
  });
  const fitted = applyFitStep(doc, step);
  return {
    ...fitted,
    content: nameBlocks(endAtLastLine(fitted.content, fitted.styles ?? {}) ?? [], { index: 0 }),
    pageBreakBefore: keepHeadingsWithContent,
  };
}
