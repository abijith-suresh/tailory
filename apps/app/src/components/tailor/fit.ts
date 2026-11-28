import type { FitTrailStep } from "@tailory/core";

import type { PageResult } from "../../server/render";

// The words the fit bar and the preview button use, and the numbers the fit moment counts
// through. No Solid here, so it tests on its own.

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** "6 lines over 1 page". */
export const overText = (lines: number, target: number) =>
  `${plural(lines, "line")} over ${plural(target, "page")}`;

/** "Fits on 1 page". */
export const fitsText = (target: number) => `Fits on ${plural(target, "page")}`;

export type Readout = {
  tone: "over" | "fits" | "none";
  text: string;
  /** More, after the text: what to do when even the tightest spacing runs over. */
  hint?: string;
};

/** What the fit bar says about a page result. */
export function readout(page: PageResult): Readout {
  const target = page.pageTarget;
  if (target === null) return { tone: "none", text: plural(page.pagesNeeded, "page") };
  if (page.fits) return { tone: "fits", text: fitsText(target) };
  return {
    tone: "over",
    text: overText(page.linesOver, target),
    hint: page.density.level >= 1 ? "at the tightest. Leave a line or two out." : undefined,
  };
}

/** The preview button on smaller screens: "Preview · 2 over", "Preview · 1 page". */
export function previewButtonText(page: PageResult | null | undefined) {
  if (!page) return "Preview";
  if (!page.fits) return `Preview · ${page.linesOver} over`;
  return `Preview · ${plural(page.pagesNeeded, "page")}`;
}

/**
 * The numbers the readout counts down through in the fit moment: lines over at each measured
 * step, keeping only the steps that bring it down (a page break can hold one step back), and 0
 * at the end when the last step fits. Every number is a real measure.
 */
export function countdown(trail: readonly FitTrailStep[]): number[] {
  const numbers: number[] = [];
  for (const step of trail) {
    const last = numbers.at(-1);
    if (last === undefined || step.linesOver < last) numbers.push(step.linesOver);
  }
  return numbers;
}
