import { describe, expect, it } from "vitest";

import type { MarkPlace } from "./pdf-marks";
import { OFF_PAGE, type Reviewable, START, stepsOf } from "./review-steps";

const line = (page: number, top: number): MarkPlace => ({
  kind: "line",
  boxes: [{ page, left: 0.1, top, width: 0.5, height: 0.02 }],
});
const cut = (page: number, top: number): MarkPlace => ({ kind: "point", page, top });

/** Changes by key, each with its step and where it shows. */
const steps = (changes: Record<string, [step: string, place: MarkPlace | null | undefined]>) =>
  stepsOf(
    Object.entries(changes).map(
      ([key, [step]]) => ({ key, step, path: [key] }) as unknown as Reviewable
    ),
    ({ key }) => changes[key]?.[1]
  );
const keys = (from: ReturnType<typeof steps>) =>
  from.map(({ key, items }) => [key, ...items.map((item) => item.key)]);

describe("the steps through what waits", () => {
  it("go down the pages, with what isn't on them last and together", () => {
    const from = steps({
      photo: ["basics", null],
      later: ["b", line(1, 0.1)],
      notes: ["notes", null],
      gone: ["c", cut(0, 0.5)],
      first: ["a", line(0, 0.2)],
    });
    expect(keys(from)).toEqual([
      ["a", "first"],
      ["c", "gone"],
      ["b", "later"],
      [OFF_PAGE, "photo", "notes"],
    ]);
  });

  it("end with the start of the application, by itself", () => {
    const from = steps({
      id: ["id", null],
      notes: ["notes", null],
      first: ["a", line(0, 0.2)],
    });
    expect(keys(from)).toEqual([
      ["a", "first"],
      [OFF_PAGE, "notes"],
      [START, "id"],
    ]);
  });

  it("take what is decided together at once, wherever its parts show", () => {
    const from = steps({
      dates: ["job", line(0, 0.3)],
      bullet: ["bullet", line(0, 0.35)],
      role: ["job", line(0, 0.2)],
      cleared: ["job", cut(0, 0.1)],
    });
    expect(keys(from)).toEqual([
      ["job", "dates", "role", "cleared"],
      ["bullet", "bullet"],
    ]);
    // What was cleared has no mark of its own beside those.
    expect(from[0]?.places).toEqual([line(0, 0.2), line(0, 0.3)]);
  });

  it("mark the same words once for two changes to them", () => {
    const from = steps({ city: ["basics", line(0, 0.1)], country: ["basics", line(0, 0.1)] });
    expect(from).toMatchObject([{ items: [{}, {}], places: [line(0, 0.1)] }]);
    expect(from[0]?.places).toHaveLength(1);
  });

  it("leave out a change while where it shows isn't known", () => {
    expect(keys(steps({ a: ["a", undefined], b: ["b", line(0, 0.1)] }))).toEqual([["b", "b"]]);
  });
});
