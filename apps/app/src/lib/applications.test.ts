import { describe, expect, it } from "vitest";

import { daysAgo, dayText, fullTime, stepDayText, stepText, stepVersion } from "./applications";

const TODAY = "2026-12-29";

describe("the day of a next step", () => {
  it.each([
    ["2026-12-29", "Today"],
    ["2026-12-30", "Tomorrow"],
    ["2027-01-05", "Tue 5 Jan"],
    ["2027-12-29", "Wed 29 Dec 2027"],
    ["2026-12-28", "Mon 28 Dec has passed"],
    ["2026-01-06", "Tue 6 Jan has passed"],
    ["2025-01-06", "Mon 6 Jan 2025 has passed"],
  ])("%s reads %s", (day, text) => {
    expect(stepDayText(day, TODAY)).toBe(text);
  });
});

describe("how long ago a day was", () => {
  it.each([
    ["2026-12-29", "today"],
    // Set where it was tomorrow already.
    ["2026-12-30", "today"],
    ["2026-12-28", "yesterday"],
    ["2026-12-16", "13 days ago"],
    ["2026-12-15", "2 weeks ago"],
    ["2026-12-08", "3 weeks ago"],
    ["2026-10-01", "3 months ago"],
    ["2025-12-01", "last year"],
  ])("%s was %s", (day, text) => {
    expect(daysAgo(day, TODAY)).toBe(text);
  });
});

it("says a whole step in one text, and tells its versions apart", () => {
  const step = { text: "Interview", at: "2027-01-06T00:00:00.000Z" };
  expect(stepText(step)).toBe("Interview, 6 Jan 2027");
  expect(stepText({ ...step, at: null })).toBe("Interview");
  expect(stepText(null)).toBe("");
  const versions = [step, { ...step, at: null }, { ...step, text: "Call" }, null].map(stepVersion);
  expect(new Set(versions).size).toBe(4);
});

it("writes a day one way, with months as a resume has them", () => {
  expect(dayText("2026-09-03")).toBe("3 Sep 2026");
  expect(dayText("2026-09-03", "2026-12-29")).toBe("3 Sep");
  // A moment is written the same, then its time.
  expect(fullTime(new Date(2026, 8, 3, 16, 5).toISOString())).toBe("3 Sep 2026, 16:05");
});
