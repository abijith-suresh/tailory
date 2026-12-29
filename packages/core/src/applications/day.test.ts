import { afterEach, describe, expect, it } from "vitest";

import { dayOf, keptDay, localDay } from "./day.ts";

const zone = process.env.TZ;
const inZone = (name: string) => {
  process.env.TZ = name;
};
afterEach(() => {
  if (zone === undefined) delete process.env.TZ;
  else process.env.TZ = zone;
});

describe("days", () => {
  it.each(["UTC", "America/Los_Angeles", "Pacific/Kiritimati"])(
    "a kept day reads as the same day in %s",
    (name) => {
      inZone(name);
      expect(dayOf(keptDay("2026-11-20"))).toBe("2026-11-20");
      expect(dayOf("2026-11-20")).toBe("2026-11-20");
    }
  );

  it("reads a time, as dates were kept before, as the day it was where the person is", () => {
    inZone("America/Los_Angeles");
    expect(dayOf("2026-11-20T02:30:00.000Z")).toBe("2026-11-19");
    expect(localDay(new Date("2026-11-20T02:30:00.000Z"))).toBe("2026-11-19");
    inZone("Pacific/Kiritimati");
    expect(dayOf("2026-11-20T20:30:00.000Z")).toBe("2026-11-21");
  });

  it.each([null, undefined, "", "soon", "2026-02-30", "2026-13-01"])("%s is no day", (text) => {
    expect(dayOf(text)).toBeNull();
  });
});
