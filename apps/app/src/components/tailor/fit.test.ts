import { describe, expect, it } from "vitest";

import type { PageResult } from "../../server/render";
import { pageOptions, pageTargetOf, pageValue, previewButtonText, readout } from "./fit";

const page = (over: Partial<PageResult>): PageResult => ({
  pagesNeeded: 1,
  pageTarget: 1,
  fits: true,
  tightened: false,
  linesOver: 0,
  lastPageFill: 0.8,
  density: { level: 0, bodyPt: 10, marginMm: 15.9 },
  message: "",
  ...over,
});

describe("the fit bar's words", () => {
  it("says how far over, what fits, and pages without a target", () => {
    expect(readout(page({ fits: false, pagesNeeded: 2, linesOver: 6 }))).toEqual({
      tone: "over",
      text: "6 lines over 1 page",
      short: "6 over",
    });
    expect(readout(page({ pageTarget: 2, pagesNeeded: 2 })).text).toBe("Fits on 2 pages");
    expect(readout(page({ pageTarget: null, pagesNeeded: 3 }))).toEqual({
      tone: "none",
      text: "3 pages",
      short: "3 pages",
    });
  });

  it("names the fit on the preview button", () => {
    expect(previewButtonText(page({ fits: false, linesOver: 2 }))).toBe("Preview · 2 lines over");
    expect(previewButtonText(page({ fits: false, linesOver: 1 }))).toBe("Preview · 1 line over");
    expect(previewButtonText(page({}))).toBe("Preview · 1 page");
    expect(previewButtonText(undefined)).toBe("Preview");
  });
});

describe("the page targets", () => {
  it("can be none, and keeps one set past three", () => {
    expect(pageOptions(null).map((option) => option.label)).toEqual(["Any", "1", "2", "3"]);
    expect(pageOptions(5).map((option) => option.label)).toEqual(["Any", "1", "2", "3", "5"]);
    expect(pageTargetOf(pageValue(null))).toBeNull();
    expect(pageTargetOf(pageValue(2))).toBe(2);
  });
});
