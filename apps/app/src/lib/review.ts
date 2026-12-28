// What agents changed that waits for the person, in words: the same ones in the review bar, on
// the marks and on the board.

import type { Conflict } from "../server/conflicts";
import type { ReviewItem } from "../server/review";

export const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** "a", "a and b", "a, b and c". */
export const listWords = (words: readonly string[]) =>
  words.length <= 2 ? words.join(" and ") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;

/** Text on one line, cut to `length`. */
export const preview = (text: string, length: number) => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > length ? `${flat.slice(0, length - 1)}…` : flat;
};

export const quote = (text: string) => `“${preview(text, 48)}”`;

/** "Changed the notes", from "changed the notes". */
export const sentence = (text: string) => `${text[0]?.toUpperCase() ?? ""}${text.slice(1)}`;

/** "Claude Code changed the headline too", or "The headline changed too". */
export const conflictTitle = ({ who, clashes }: Conflict) => {
  const what =
    clashes.length > 2
      ? `${clashes.length} of the same things`
      : listWords(clashes.map(({ name }) => name));
  return who ? `${who} changed ${what} too` : `${sentence(what)} changed too`;
};

/** The agents that made `items`, each once. */
export const agentsOf = (items: readonly Pick<ReviewItem, "who">[]) => [
  ...new Set(items.flatMap((item) => item.who)),
];

/** The same in words: "Claude Code", or "Claude Code and Codex". */
export const reviewers = (items: readonly Pick<ReviewItem, "who">[]) => listWords(agentsOf(items));

export const possessive = (who: string) => `${who}${who.endsWith("s") ? "’" : "’s"}`;

/** What `items` did, for a screen reader: "Claude Code reworded: Led…", or a count and each. */
export const describeChanges = (items: readonly Pick<ReviewItem, "who" | "label">[]) => {
  const said = items.map((item) => `${listWords(item.who)} ${item.label}`);
  return said.length === 1 ? (said[0] as string) : `${said.length} changes: ${said.join("; ")}`;
};

/** When the latest of `items` was made. */
export const latestOf = (items: readonly Pick<ReviewItem, "at">[]) =>
  items
    .map((item) => item.at)
    .sort()
    .at(-1) ?? "";

/** Changes to more parts than this are counted, not named. */
const NAMED = 4;

/** What agents did in `items`, after their names: "moved it to Applied, changed the notes, reworded 3 bullets and left out 2". */
export const describeReview = (items: readonly ReviewItem[]) => {
  const count = (group: NonNullable<ReviewItem["group"]>) =>
    items.filter((item) => item.group === group).length;
  const changed = [...new Set(items.flatMap((item) => item.part ?? []))];
  const [reworded, leftOut, putBack] = [count("reworded"), count("left out"), count("put back")];
  return listWords([
    ...items.filter((item) => !item.group && !item.part).map((item) => item.title),
    ...(changed.length === 0
      ? []
      : [
          `changed ${changed.length > NAMED ? `${changed.length} ${items.some((item) => item.section) ? "sections" : "details"}` : listWords(changed)}`,
        ]),
    ...(reworded > 0 ? [`reworded ${plural(reworded, "bullet")}`] : []),
    ...(leftOut > 0 ? [`left out ${leftOut}`] : []),
    ...(putBack > 0 ? [`put back ${putBack}`] : []),
  ]);
};
