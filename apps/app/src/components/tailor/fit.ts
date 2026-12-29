import { plural } from "../../lib/review";
import type { PageResult } from "../../server/render";

// The page targets on offer, and the words the fit bar and the preview button use. No Solid
// here, so it tests on its own.

/** The page targets on offer: none, one to three, and one an agent set past them. */
export function pageOptions(target: number | null) {
  const pages = ["1", "2", "3"];
  if (target !== null && target > 3) pages.push(String(target));
  return [{ value: "", label: "Any" }, ...pages.map((value) => ({ value, label: value }))];
}

export const pageValue = (target: number | null) => (target === null ? "" : String(target));
export const pageTargetOf = (value: string) => (value === "" ? null : Number(value));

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

/** The preview button on smaller screens: "Preview · 2 lines over", "Preview · 1 page". */
export function previewButtonText(page: PageResult | null | undefined) {
  if (!page) return "Preview";
  if (!page.fits) return `Preview · ${plural(page.linesOver, "line")} over`;
  return `Preview · ${plural(page.pagesNeeded, "page")}`;
}
