import type { FitTrailStep } from "@tailory/core";

import { plural } from "../../lib/review";
import type { PageResult } from "../../server/render";

// The words the fit bar and the preview button use, and the numbers the fit moment counts
// through. No Solid here, so it tests on its own.

/** "6 lines over 1 page". */
export const overText = (lines: number, target: number) =>
  `${plural(lines, "line")} over ${plural(target, "page")}`;

/** "Fits on 1 page". */
export const fitsText = (target: number) => `Fits on ${plural(target, "page")}`;

export type Readout = {
  tone: "over" | "fits" | "none";
  text: string;
  /** The same where there is little room: "6 over". */
  short: string;
};

export const overReadout = (lines: number, target: number): Readout => ({
  tone: "over",
  text: overText(lines, target),
  short: `${lines} over`,
});

export const fitsReadout = (target: number): Readout => ({
  tone: "fits",
  text: fitsText(target),
  short: "Fits",
});

/** What the fit bar says about a page result. */
export function readout(page: PageResult): Readout {
  const target = page.pageTarget;
  const pages = plural(page.pagesNeeded, "page");
  if (target === null) return { tone: "none", text: pages, short: pages };
  return page.fits ? fitsReadout(target) : overReadout(page.linesOver, target);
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
