import { isServer } from "@solidjs/web";
import { createEffect, createMemo, createSignal, onCleanup } from "solid-js";

import { inPlace } from "../../lib/focus";
import { type DrawnPage, drawPdf } from "../../lib/pdf-pages";
import type { PrintedPreview } from "../../server/render";
import { mapPrint } from "./print-map";

/** What there is to draw: a PDF, and for an editor where each part of it prints. */
export type Print = { pdf: string } & Partial<Omit<PrintedPreview, "pdf">> & {
    /** It shows what the person just did here, so it may bring that into view. */
    own?: boolean;
  };

type Drawn = {
  pages: readonly DrawnPage[];
  /** The print the pages show, or the one that couldn't be drawn. */
  of: Print | null;
  failed: boolean;
};

/**
 * How many pixels wide to draw a page that shows `width` wide: three for every two CSS pixels, or
 * as many as the screen has. Fewer crowd the letters of a small page together; many more lose thin
 * strokes when the canvas is scaled down. In steps, so that a window being resized draws less often.
 */
const STEP = 32;
const pixelsFor = (width: number) => {
  const density = Math.min(Math.max(window.devicePixelRatio || 1, 1.5), 3);
  return Math.ceil((width * density) / STEP) * STEP;
};

const NOTHING: Drawn = { pages: [], of: null, failed: false };

/** How many resumes keep a picture of their last pages. */
const KEPT = 4;
const kept = new Map<string, Drawn>();

/**
 * Keeps the pages as a picture of no print: it has no text to find anything by, so nothing is
 * placed on it, or taken as drawn, until the print is drawn again.
 */
const keep = (key: string, { pages }: Drawn) => {
  kept.delete(key);
  if (pages.length === 0) return;
  kept.set(key, {
    pages: pages.map((page) => ({ ...page, runs: [], look: "" })),
    of: null,
    failed: false,
  });
  for (const old of [...kept.keys()].slice(0, -KEPT)) kept.delete(old);
};

export type Drawing = ReturnType<typeof createDrawing>;

/**
 * Keeps a print drawn. The last pages stay until the next ones are ready, and then go all at once.
 * They are drawn for the width they show at, once the `Resume` has said it.
 * `print` is undefined while there is nothing to go on, and null when nothing prints.
 * `key` says whose resume it is: it starts on the pages that one last showed, until it is drawn.
 */
export function createDrawing(key: string, print: () => Print | null | undefined) {
  const [drawn, setDrawn] = createSignal<Drawn>((!isServer && kept.get(key)) || NOTHING);
  const [pixels, setPixels] = createSignal(0);
  let run = 0;
  /** What was drawn last, or is being drawn. */
  let latest: { pdf?: string; wide?: number } = {};

  // Made on the server too, so that hydration lines up; only its body is skipped there.
  createEffect(
    () => ({ next: print(), wide: pixels() }),
    ({ next, wide }) => {
      if (isServer || next === undefined) return;
      if (!next) {
        run++;
        latest = {};
        kept.delete(key);
        setDrawn(NOTHING);
        return;
      }
      if (!wide || (latest.pdf === next.pdf && latest.wide === wide)) return;
      const current = ++run;
      latest = { pdf: next.pdf, wide };
      const stale = () => current !== run;
      drawPdf(next.pdf, wide, drawn().pages, stale).then(
        (pages) => {
          if (!pages || stale()) return;
          const now = { pages, of: next, failed: false };
          keep(key, now);
          inPlace(() => setDrawn(now));
        },
        () => {
          if (stale()) return;
          kept.delete(key);
          inPlace(() => setDrawn({ pages: [], of: next, failed: true }));
        }
      );
    }
  );
  onCleanup(() => {
    run++;
  });

  /** Which part of the resume is where on the pages, when the print says. */
  const map = createMemo(() => {
    const { pages, of } = drawn();
    const { pageSize, margins, blocks, inline } = of ?? {};
    if (!pageSize || !margins || !blocks || !inline) return null;
    return mapPrint(
      { pageSize, margins, blocks, inline },
      pages.flatMap((page) => page.runs)
    );
  });

  return {
    pages: () => drawn().pages,
    of: () => drawn().of,
    map,
    failed: () => drawn().failed,
    /** The pages show this wide, in CSS pixels. */
    showAt: (width: number) => {
      setPixels(pixelsFor(width));
    },
  };
}
