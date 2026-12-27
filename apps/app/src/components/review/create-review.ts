import { createEffect, createMemo, createSignal } from "solid-js";

import { plural, possessive, reviewers } from "../../lib/review";
import { toast } from "../../lib/toast";
import type { ChangeTarget } from "../../server/data";
import type { WriteResult } from "../../server/pages";
import type { ReviewItem } from "../../server/review";
import { keepChanges, undoChanges, undoLoggedChange } from "../../server/review-functions";
import { createMarkFocus } from "./mark-focus";

/**
 * Runs a write the way the page does, then shows what is there now, or goes to the path `next`
 * gives. Null when it didn't happen, which the page has said by then.
 */
export type Run = <T>(
  work: () => Promise<WriteResult<T>>,
  next?: (value: T) => string | null
) => Promise<T | null>;

/** The changes whose popover is open, and what it opened from. */
type Opened<Item> = {
  items: readonly Item[];
  anchor: HTMLElement;
  /** Opened from its mark on the page, so the page shows what it says now. */
  marked: boolean;
};

type Page<Item> = {
  target: () => ChangeTarget;
  /** What waits, as the page last loaded it. */
  items: () => readonly Item[];
  busy: () => boolean;
  run: Run;
  /** What the changes are in, which takes focus once none are left to focus. */
  home: () => HTMLElement | null;
};

/** "Your own changes to the headline and the notes stay." */
const staying = (names: readonly string[]) => {
  if (names.length === 0) return [];
  if (names.length > 2) return [`Your own ${names.length} changes stay`];
  return [
    `Your own ${names.length === 1 ? "change" : "changes"} to ${names.join(" and ")} ${names.length === 1 ? "stays" : "stay"}`,
  ];
};

/**
 * Reviewing what agents changed, for any page: what still waits, whose popover is open, and Keep
 * and Undo for some changes or all of them. Each answer covers what the page showed and no more, and
 * can be taken back.
 */
export function createReview<Item extends ReviewItem>(page: Page<Item>) {
  // Changes someone just answered go at once; the next load has them gone for real.
  const [settling, setSettling] = createSignal<ReadonlySet<string>>(new Set());
  const [opened, setOpened] = createSignal<Opened<Item> | null>(null);
  const focus = createMarkFocus(page.home);

  createEffect(page.items, () => {
    setSettling(new Set<string>());
  });

  const items = () => page.items().filter((item) => !settling().has(item.key));

  /** What the popover shows: those it opened with that still wait. */
  const open = createMemo((): Opened<Item> | null => {
    const at = opened();
    const left = items().filter((item) => at?.items.some(({ key }) => key === item.key));
    return at && left.length > 0 ? { ...at, items: left } : null;
  });

  const answer = async (verdict: "keep" | "undo", chosen: readonly Item[], bar = false) => {
    if (bar) focus.fromBar();
    if (bar || open()?.items.length === chosen.length) setOpened(null);
    const many = bar || chosen.length > 1;
    const every = chosen.length === items().length;
    setSettling(new Set(chosen.map((item) => item.key)));
    const send = verdict === "keep" ? keepChanges : undoChanges;
    const shown = chosen.map(({ path, version }) => ({ path, version }));
    const target = page.target();
    const done = await page.run(
      () => send(target, shown),
      ({ removed }) => (removed ? "/" : null)
    );
    if (!done) {
      setSettling(new Set<string>());
      return;
    }
    const { changeId, changedSince, stays, removed } = done;
    const one = verdict === "keep" ? "Kept" : "Undone";
    const whole = `${verdict === "keep" ? "Kept" : "Undid"} ${every ? `${possessive(reviewers(chosen))} changes` : plural(chosen.length, "change")}`;
    const said = [
      ...(changeId ? [many ? whole : one] : []),
      ...(changedSince > 0
        ? [`${many ? "Some" : "It"} changed again since you opened this page`]
        : []),
      ...(verdict === "undo" ? staying(stays) : []),
    ];
    // Another tab, or another click, got there first.
    if (said.length === 0)
      said.push(many ? "Those were already reviewed" : "That was already reviewed");
    toast(said.length > 1 ? `${said.join(". ")}.` : (said[0] as string), {
      leaves: removed,
      action: changeId
        ? {
            label: verdict === "keep" ? "Undo" : "Redo",
            run: () =>
              void page.run(
                () => undoLoggedChange(changeId),
                () =>
                  removed && target.kind === "application" ? `/applications/${target.id}` : null
              ),
          }
        : undefined,
    });
  };

  return {
    items,
    busy: page.busy,
    open,
    focus,
    close: () => setOpened(null),
    /** Opens the popover for `next`, or closes it when it is open there already. */
    toggle(next: Opened<Item>) {
      // Ask the page, not only the state: after Escape the popover is hidden a task before its
      // toggle event clears the state, and an Enter in between must open it again.
      const shown = document.querySelector(".change-pop:popover-open") !== null;
      setOpened(shown && open()?.items[0]?.key === next.items[0]?.key ? null : next);
    },
    keep: (chosen: readonly Item[]) => answer("keep", chosen),
    undo: (chosen: readonly Item[]) => answer("undo", chosen),
    keepAll: () => answer("keep", items(), true),
    undoAll: () => answer("undo", items(), true),
  };
}

export type Review<Item extends ReviewItem> = ReturnType<typeof createReview<Item>>;
