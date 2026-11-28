import { describe, expect, it } from "vitest";

import type { PageResult } from "../../server/render";
import { countdown, previewButtonText, readout } from "./fit";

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
      hint: undefined,
    });
    expect(readout(page({ pageTarget: 2, pagesNeeded: 2 })).text).toBe("Fits on 2 pages");
    expect(readout(page({ pageTarget: null, pagesNeeded: 3 }))).toEqual({
      tone: "none",
      text: "3 pages",
    });
  });

  it("says to leave something out once it is at the tightest", () => {
    const tightest = page({
      fits: false,
      linesOver: 1,
      density: { level: 1, bodyPt: 9.5, marginMm: 10 },
    });
    expect(readout(tightest)).toMatchObject({
      text: "1 line over 1 page",
      hint: "at the tightest. Leave a line or two out.",
    });
  });

  it("names the fit on the preview button", () => {
    expect(previewButtonText(page({ fits: false, linesOver: 2 }))).toBe("Preview · 2 over");
    expect(previewButtonText(page({}))).toBe("Preview · 1 page");
    expect(previewButtonText(undefined)).toBe("Preview");
  });
});

describe("countdown", () => {
  const step = (stepIndex: number, linesOver: number) => ({
    stepIndex,
    level: stepIndex / 10,
    pagesNeeded: linesOver > 0 ? 2 : 1,
    linesOver,
  });

  it("counts down through the measured steps that bring it down, to zero", () => {
    expect(
      countdown([step(0, 6), step(1, 5), step(2, 5), step(3, 7), step(4, 2), step(5, 0)])
    ).toEqual([6, 5, 2, 0]);
  });

  it("ends above zero when even the tightest runs over", () => {
    expect(countdown([step(0, 9), step(1, 4)])).toEqual([9, 4]);
    expect(countdown([])).toEqual([]);
  });
});
