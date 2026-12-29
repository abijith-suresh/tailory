import type { ResumeSectionKey } from "@tailory/core";

/**
 * `order` with `key` moved to place `to` among the sections in `listed`. It goes just past the one
 * that is there, so every other section keeps its order, listed or not: an empty one comes back
 * where it was once it is filled. Null when nothing moves.
 */
export function moveSection(
  order: readonly ResumeSectionKey[],
  listed: readonly ResumeSectionKey[],
  key: ResumeSectionKey,
  to: number
): ResumeSectionKey[] | null {
  const from = listed.indexOf(key);
  const passed = listed[to];
  if (from < 0 || !passed || passed === key) return null;
  const next = order.filter((other) => other !== key);
  next.splice(next.indexOf(passed) + (to > from ? 1 : 0), 0, key);
  return next;
}
