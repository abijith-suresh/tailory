// The stops on the way through what agents changed: what the review bar counts, and what one
// popover answers. A stop is one place. Everything decided there together is one of them, and so is
// everything that has no place on the page, which the bar holds.

import type { ReviewItem } from "../server/review";
import { EXISTS, sameJson } from "./edits";
import { downThePage, type MarkPlace } from "./pdf-marks";

/** A change that knows what it is decided together with. */
export type Reviewable = ReviewItem & { step: string };

export type Step<Item> = {
  key: string;
  items: Item[];
  /** Where it shows, down the pages. None for what isn't on them. */
  places: MarkPlace[];
};

/** The step for what isn't on the page. */
export const OFF_PAGE = "off the page";

/** The step for an application an agent started, which is decided by itself. */
export const START = "the start";

/** Whether a change is the start of the application: undoing it deletes the application. */
export const isStart = ({ path }: Pick<Reviewable, "path">) => sameJson(path, EXISTS);

/**
 * The steps through `items` in the order they print, then what isn't on the page, then the start of
 * the application. `placeOf` says where a change shows: null for nowhere, and undefined while that
 * isn't known, which leaves it out.
 */
export function stepsOf<Item extends Reviewable>(
  items: readonly Item[],
  placeOf: (item: Item) => MarkPlace | null | undefined
): Step<Item>[] {
  const steps = new Map<string, Step<Item>>();
  for (const item of items) {
    const place = placeOf(item);
    if (place === undefined) continue;
    const key = place ? item.step : isStart(item) ? START : OFF_PAGE;
    const step = steps.get(key) ?? { key, items: [], places: [] };
    step.items.push(item);
    // A city and its country are the same words on the page.
    if (place && !step.places.some((other) => sameJson(other, place))) step.places.push(place);
    steps.set(key, step);
  }
  const all = [...steps.values()].map((step) => {
    const places = step.places.toSorted(downThePage);
    // What is gone needs no mark of its own where something it goes with has one.
    const shown = places.filter(({ kind }) => kind !== "point");
    return { ...step, places: shown.length > 0 ? shown : places.slice(0, 1) };
  });
  const start = ({ places }: Step<Item>) => places[0];
  return all.sort((a, b) => {
    const [one, other] = [start(a), start(b)];
    if (one && other) return downThePage(one, other);
    return Number(!one) - Number(!other) || Number(a.key === START) - Number(b.key === START);
  });
}
