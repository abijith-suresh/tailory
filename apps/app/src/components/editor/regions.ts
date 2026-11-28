import type { PreviewBlock } from "../../server/render";

/** One line of text on a page: its top and bottom edge, in points from the page's top. */
export type TextLine = { top: number; bottom: number };

/** A stretch of one page, in points from its top. */
export type Region = { page: number; top: number; bottom: number };

/** What the preview points at: a section (`basics` or a section key), or one entry in it. */
export type PreviewTarget = { section: string; item?: string | null };

const matches = (block: PreviewBlock, target: PreviewTarget) =>
  block.section === target.section && (!target.item || block.item === target.item);

/**
 * Where a section or entry sits on the printed pages, one region per page it reaches. Blocks say
 * where each part starts; the text lines on the page say where it ends, so a region stops under
 * its last line rather than at the next block.
 */
export function regionsFor(
  blocks: readonly PreviewBlock[],
  lines: readonly (readonly TextLine[])[],
  target: PreviewTarget
): Region[] {
  const regions: Region[] = [];
  let index = 0;
  while (index < blocks.length) {
    const first = blocks[index];
    if (!first || !matches(first, target)) {
      index++;
      continue;
    }
    let last = index;
    while (
      blocks[last + 1] &&
      matches(blocks[last + 1] as PreviewBlock, target) &&
      blocks[last + 1]?.page === first.page
    ) {
      last++;
    }
    const next = blocks[last + 1];
    const limit = next && next.page === first.page ? next.top : Number.POSITIVE_INFINITY;
    const onPage = lines[first.page - 1] ?? [];
    let bottom = first.top + 12;
    for (const line of onPage) {
      if (line.top >= first.top - 1 && line.top < limit - 0.5)
        bottom = Math.max(bottom, line.bottom);
    }
    regions.push({ page: first.page, top: first.top, bottom: Math.min(bottom, limit) });
    index = last + 1;
  }
  return regions;
}
