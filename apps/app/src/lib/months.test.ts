import { describe, expect, it } from "vitest";

import { dateRange, formatMonth, isPresent, monthRank, parseMonth } from "./months";

describe("resume dates", () => {
  it("reads every form the profile holds", () => {
    expect(parseMonth("Mar 2021")).toEqual({ year: 2021, month: 2 });
    expect(parseMonth("March 2021")).toEqual({ year: 2021, month: 2 });
    expect(parseMonth("2021-03")).toEqual({ year: 2021, month: 2 });
    expect(parseMonth("2021")).toEqual({ year: 2021, month: null });
    expect(parseMonth("Present")).toBeNull();
    expect(parseMonth("someday")).toBeNull();
    expect(parseMonth("2021-13")).toBeNull();
  });

  it("writes them the way the profile keeps them", () => {
    expect(formatMonth({ year: 2019, month: 5 })).toBe("Jun 2019");
    expect(formatMonth({ year: 2019, month: null })).toBe("2019");
  });

  it("sorts in time order, with Present last and nonsense first", () => {
    const sorted = ["Present", "Jun 2019", "2018", "oops", "2019-01"].sort(
      (a, b) => monthRank(a) - monthRank(b)
    );
    expect(sorted).toEqual(["oops", "2018", "2019-01", "Jun 2019", "Present"]);
    expect(isPresent("current")).toBe(true);
  });

  it("shows a range as a row does", () => {
    expect(dateRange("Mar 2022", "Present")).toBe("Mar 2022 – Now");
    expect(dateRange("Jun 2019", "Feb 2022")).toBe("Jun 2019 – Feb 2022");
    expect(dateRange("Oct 2023", "Oct 2023")).toBe("Oct 2023");
    expect(dateRange("", "")).toBe("");
  });
});
