import { sameJson } from "./context";

// What changed between two versions of a document, field by field, and how to carry one of those
// changes into another version. Review and undo are both built from these: keeping carries an edit
// into the version the person accepted, undoing carries the earlier value back.

export type Tree = Record<string, unknown>;

/** Where an edit is: keys into the document, and ids into its lists of items. */
export type Path = readonly string[];

/** One field, or one whole item, that differs. `undefined` is a side that doesn't have it. */
export type Edit = { path: Path; before: unknown; after: unknown };

type Item = { id: string };

/** Ends the path of an edit to the order of a list's items. */
export const ORDER = "#order";

/** Fields that only make sense together change together. */
const isWhole = ([first, second, third]: Path) =>
  first === "standing" ||
  (first === "rewordings" && second !== undefined) ||
  (first === "basics" && (second === "location" || (second === "profiles" && third !== undefined)));

const isTree = (value: unknown): value is Tree =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isItems = (value: unknown): value is Item[] =>
  Array.isArray(value) && value.every((item) => isTree(item) && typeof item.id === "string");

const isBlank = (value: unknown): boolean =>
  value === undefined ||
  value === null ||
  value === "" ||
  (isTree(value) && Object.values(value).every(isBlank));

const same = (a: unknown, b: unknown) => (isBlank(a) && isBlank(b)) || sameJson(a, b);

const diffItems = (before: Item[], after: Item[], path: Path): Edit[] => {
  const was = new Map(before.map((item) => [item.id, item]));
  const now = new Map(after.map((item) => [item.id, item]));
  const ids = new Set([...was.keys(), ...now.keys()]);
  const edits = [...ids].flatMap((id) => diff(was.get(id), now.get(id), [...path, id]));
  const orderBefore = [...was.keys()].filter((id) => now.has(id));
  const orderAfter = [...now.keys()].filter((id) => was.has(id));
  return sameJson(orderBefore, orderAfter)
    ? edits
    : [...edits, { path: [...path, ORDER], before: orderBefore, after: orderAfter }];
};

/** Every edit that leads from `before` to `after`. Blank and missing text count as the same. */
export const diff = (before: unknown, after: unknown, path: Path = []): Edit[] => {
  if (same(before, after)) return [];
  if (!isWhole(path)) {
    if (isTree(before) && isTree(after)) {
      const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
      return [...keys].flatMap((key) => diff(before[key], after[key], [...path, key]));
    }
    if (Array.isArray(before) || Array.isArray(after)) {
      const [was, now] = [before ?? [], after ?? []];
      if (isItems(was) && isItems(now)) return diffItems(was, now, path);
    }
  }
  return [{ path, before, after }];
};

/** Whether one path is the other, or is inside it. */
export const overlaps = (a: Path, b: Path) =>
  a.slice(0, b.length).every((key, index) => key === b[index]);

const carryItem = ([id, ...rest]: Path, from: Item[], onto: Item[]): Item[] => {
  if (id === ORDER) {
    const rank = new Map(from.map((item, index) => [item.id, index]));
    const place = (item: Item) => rank.get(item.id) ?? -1;
    const shared = onto.filter((item) => rank.has(item.id)).sort((a, b) => place(a) - place(b));
    return onto.map((item) => (rank.has(item.id) ? (shared.shift() as Item) : item));
  }
  const item = from.find((entry) => entry.id === id);
  if (!item) return onto.filter((entry) => entry.id !== id);
  if (onto.some((entry) => entry.id === id)) {
    return onto.map((entry) => (entry.id === id ? (carryPath(rest, item, entry) as Item) : entry));
  }
  // It isn't there yet: it goes after the nearest item before it that is.
  const previous = from
    .slice(0, from.indexOf(item))
    .findLast((entry) => onto.some((other) => other.id === entry.id));
  const at = previous ? onto.findIndex((entry) => entry.id === previous.id) + 1 : 0;
  return onto.toSpliced(at, 0, item);
};

const carryPath = (path: Path, from: unknown, onto: unknown): unknown => {
  const [key, ...rest] = path;
  // Without the item an edit is inside, the whole item comes along.
  if (key === undefined || onto === undefined) return from;
  if (Array.isArray(from) || Array.isArray(onto)) {
    return carryItem(path, (from ?? []) as Item[], onto as Item[]);
  }
  return { ...(onto as Tree), [key]: carryPath(rest, (from as Tree)[key], (onto as Tree)[key]) };
};

/** `onto`, with what `from` has at each of `paths`. */
export const carry = (paths: readonly Path[], from: Tree, onto: Tree): Tree =>
  paths.reduce((tree, path) => carryPath(path, from, tree) as Tree, onto);

/**
 * `document` with the edits from `before` to `after` taken back. What has changed again since
 * stays as it is.
 */
export const takeBack = (before: Tree, after: Tree, document: Tree): Tree => {
  const later = diff(after, document);
  const paths = diff(before, after)
    .map((edit) => edit.path)
    .filter((path) => !later.some((edit) => overlaps(edit.path, path)));
  return carry(paths, before, document);
};
