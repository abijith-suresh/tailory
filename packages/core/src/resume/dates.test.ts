import { describe, expect, it } from "vitest";

import { formatDateRange, formatMonth, isPresent, monthRank, parseMonth } from "./dates.ts";

describe("resume dates", () => {
  it("reads every form the profile holds", () => {
    for (const march of ["Mar 2021", "March 2021", "2021-03", "2021-03-15", "03/2021"]) {
      expect(parseMonth(march), march).toEqual({ year: 2021, month: 2 });
    }
    expect(parseMonth("Sept. 2021")).toEqual({ year: 2021, month: 8 });
    expect(parseMonth("2021")).toEqual({ year: 2021, month: null });
    for (const other of ["Present", "someday", "Marble 2021", "2021-13", "13/2021", ""]) {
      expect(parseMonth(other), other).toBeNull();
    }
  });

  it("writes them as the month picker does", () => {
    expect(formatMonth({ year: 2019, month: 5 })).toBe("Jun 2019");
    expect(formatMonth({ year: 2019, month: null })).toBe("2019");
  });

  it("prints a range, and text it can't read as written", () => {
    expect(formatDateRange("2022-03", "present")).toBe("Mar 2022 – Present");
    expect(formatDateRange("2018-01-15", "March 2021")).toBe("Jan 2018 – Mar 2021");
    expect(formatDateRange("2014", "2017")).toBe("2014 – 2017");
    expect(formatDateRange("Summer 2019", "Now")).toBe("Summer 2019 – Present");
    expect(formatDateRange("2023-10-01", "Oct 2023")).toBe("Oct 2023");
    expect(formatDateRange("2023-10")).toBe("Oct 2023");
    expect(formatDateRange("", "")).toBeUndefined();
  });

  it("sorts in time order, with Present last and nonsense first", () => {
    const sorted = ["Present", "Jun 2019", "2018", "oops", "2019-01"].sort(
      (a, b) => monthRank(a) - monthRank(b)
    );
    expect(sorted).toEqual(["oops", "2018", "2019-01", "Jun 2019", "Present"]);
    expect(monthRank("Till date")).toBe(monthRank("Present"));
    expect(isPresent("current")).toBe(true);
  });
});
