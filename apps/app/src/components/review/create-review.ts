import { createEffect, createMemo, createSignal } from "solid-js";

import { textField } from "../../lib/focus";
import type { MarkPlace } from "../../lib/pdf-marks";
import { plural, possessive, reviewers } from "../../lib/review";
import { isStart, type Reviewable, START, type Step, stepsOf } from "../../lib/review-steps";
import { toast } from "../../lib/toast";
import type { ChangeTarget } from "../../server/data";
import type { WriteResult } from "../../server/pages";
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

type Page<Item> = {
  target: () => ChangeTarget;
  /** What waits, as the page last loaded it. */
  items: () => readonly Item[];
  /** Where a change shows: null for nowhere, undefined while the pages for it aren't drawn. */
  placeOf: (item: Item) => MarkPlace | null | undefined;
  busy: () => boolean;
  /** The pages on screen are the ones the items are about. */
  drawn: () => boolean;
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

/** The longest an answer waits for the pages it changed, which can fail to print. */
const PAGES_MS = 1000;

/** A change as it is now. One that changed again since it was looked at hasn't been. */
const version = (item: Reviewable) => `${item.key} ${item.version}`;

const keysOf = (items: readonly { key: string }[]) => items.map(({ key }) => key);

/**
 * Reviewing what agents changed, for any page: what still waits, in steps from one place to the
 * next, which one is open, and Keep and Undo for one step or everything. Each answer covers what the
 * page showed and no more, and can be taken back. An answer to a whole step goes on to the next.
 */
export function createReview<Item extends Reviewable>(page: Page<Item>) {
  // Changes someone just answered go at once; the next load has them gone for real.
  const [settling, setSettling] = createSignal<ReadonlySet<string>>(new Set());
  /** The changes the popover opened with, by key: steps are made anew as the page changes. */
  const [opened, setOpened] = createSignal<readonly string[] | null>(null);
  /** How often a step was opened. */
  const [shows, setShows] = createSignal(0);
  /** Those it had open last, which is where previous and next go on from. */
  const [last, setLast] = createSignal<readonly string[]>([]);
  const [seen, setSeen] = createSignal<ReadonlySet<string>>(new Set());
  /** Review was pressed before the pages were drawn. */
  const [starting, setStarting] = createSignal(false);
  /** The step an answer went on to moves with its mark when the pages are drawn again. */
  const [moving, setMoving] = createSignal(false);
  /** An answer now could be to something else, or land beside the popover and close it. */
  const busy = createMemo(() => page.busy() || moving());
  const focus = createMarkFocus(page.home);

  createEffect(
    () => ({ wait: moving() && !page.busy(), drawn: page.drawn() }),
    ({ wait, drawn }) => {
      if (!wait) return;
      if (drawn) {
        setMoving(false);
        return;
      }
      const timer = setTimeout(() => setMoving(false), PAGES_MS);
      return () => clearTimeout(timer);
    }
  );

  createEffect(page.items, () => {
    setSettling(new Set<string>());
  });

  const items = createMemo(() => page.items().filter((item) => !settling().has(item.key)));
  /**
   * Where each shows. An answer can change the words another one is found by, so until the page is
   * drawn again it stays where it was: a step in review doesn't go away under the person.
   */
  const places = createMemo((before?: ReadonlyMap<string, MarkPlace | null | undefined>) => {
    const placed = (item: Item) => {
      const place = page.placeOf(item);
      return place === undefined ? before?.get(item.key) : place;
    };
    return new Map(items().map((item) => [item.key, placed(item)] as const));
  });
  const steps = createMemo(() => stepsOf(items(), ({ key }) => places().get(key)));
  /** Whether every change has its step, which takes the pages to be drawn. */
  const known = () => steps().reduce((sum, step) => sum + step.items.length, 0) === items().length;

  /** What Undo all undoes. */
  const undoable = createMemo(() => items().filter((item) => !isStart(item)));

  const stepWith = (keys: readonly string[]) =>
    steps().findIndex((step) => step.items.some(({ key }) => keys.includes(key)));

  /** What the popover shows: the changes it opened with that still wait. */
  const open = createMemo((): Step<Item> | null => {
    const keys = opened();
    const step = keys && steps()[stepWith(keys)];
    if (!step) return null;
    return { ...step, items: step.items.filter(({ key }) => keys.includes(key)) };
  });

  const looked = (step: Step<Item>) => step.items.every((item) => seen().has(version(item)));

  const show = (step: Step<Item> | undefined) => {
    setStarting(false);
    if (!step) {
      setOpened(null);
      return;
    }
    setShows((count) => count + 1);
    setOpened(keysOf(step.items));
    setLast(keysOf(step.items));
    setSeen(new Set([...seen(), ...step.items.map(version)]));
  };

  /** The first step nobody looked at, or the first. */
  const first = () => steps().find((step) => !looked(step)) ?? steps()[0];
  createEffect(
    () => starting() && known(),
    (go) => {
      if (!go) return;
      // The person has gone on to type meanwhile.
      if (textField()) setStarting(false);
      else show(first());
    }
  );

  // Focus that was on a mark finds its way back when the marks change.
  createEffect(
    () => (open() ? null : steps()),
    (shown) => {
      if (shown) focus.restore();
    }
  );

  /**
   * Goes on from an answer to `chosen`: to the step after it now, or once that is drawn. An Undo
   * doesn't go on to the start, where the button in its place deletes the application.
   */
  const goOnFrom = (chosen: readonly Item[], verdict: "keep" | "undo" = "keep") => {
    const at = stepWith(keysOf(chosen));
    const others = chosen.length < items().length;
    const rest = [...steps().slice(at + 1), ...steps().slice(0, Math.max(at, 0))];
    const next = others ? rest.find(({ key }) => verdict === "keep" || key !== START) : undefined;
    const later = others && !next && !known();
    return () => {
      show(next);
      setStarting(later);
    };
  };

  const answer = async (verdict: "keep" | "undo", chosen: readonly Item[], bar = false) => {
    if (bar) focus.fromBar();
    const asked = opened();
    const seenHere = items().map(({ path, version }) => ({ path, version }));
    const every = chosen.length === items().length;
    const deletes = verdict === "undo" && chosen.some(isStart);
    const goOn = goOnFrom(chosen, verdict);
    const whole = bar || open()?.items.length === chosen.length;
    const many = bar || chosen.length > 1;
    setSettling(new Set(keysOf(chosen)));
    if (bar || deletes) show(undefined);
    else if (whole) {
      goOn();
      setMoving(true);
    }
    const shown = chosen.map(({ path, version }) => ({ path, version }));
    const target = page.target();
    const done = await page.run(
      () =>
        verdict === "keep" ? keepChanges(target, shown) : undoChanges(target, shown, seenHere),
      ({ removed }) => (removed ? "/" : null)
    );
    if (!done) {
      setSettling(new Set<string>());
      if (!bar) setOpened(asked);
      return;
    }
    const { changeId, changedSince, stays, removed } = done;
    const one = verdict === "keep" ? "Kept" : "Undone";
    const all = `${verdict === "keep" ? "Kept" : "Undid"} ${every ? `${possessive(reviewers(chosen))} changes` : plural(chosen.length, "change")}`;
    const said = [
      ...(changeId ? [removed ? "Application deleted" : many ? all : one] : []),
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
            label: verdict === "keep" || removed ? "Undo" : "Redo",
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
    steps,
    busy,
    open,
    shows,
    focus,
    undoable,
    known: createMemo(known),
    /** Where the review is among the steps, from 0, or -1 when that step is gone. */
    at: createMemo(() => stepWith(opened() ?? last())),
    /** Whether anything that waits has been looked at, and whether all of it has. */
    begun: createMemo(() => items().some((item) => seen().has(version(item)))),
    through: createMemo(() => known() && steps().every(looked)),
    close: () => setOpened(null),
    /** Opens the first step, once the pages are there to show it on. */
    start() {
      if (known()) show(first());
      else setStarting(true);
    },
    /** Opens the step it was on again, after a click beside it closed it. */
    reopen() {
      const step = steps()[stepWith(last())];
      if (step) show(step);
    },
    /** Goes to the step after this one, or before it, and round from the last to the first. */
    go(by: 1 | -1) {
      const count = steps().length;
      const at = stepWith(opened() ?? last());
      show(steps()[at < 0 ? (by > 0 ? 0 : count - 1) : (at + by + count) % count]);
    },
    /** Opens a step, or closes it when it is open already. */
    toggle(step: Step<Item>) {
      // Ask the page, not only the state: after Escape the popover is hidden a task before its
      // toggle event clears the state, and an Enter in between must open it again.
      const shown = document.querySelector(".change-pop:popover-open") !== null;
      show(shown && open()?.key === step.key ? undefined : step);
    },
    goOnFrom,
    keep: (chosen: readonly Item[]) => answer("keep", chosen),
    undo: (chosen: readonly Item[]) => answer("undo", chosen),
    keepAll: () => answer("keep", items(), true),
    /** The application an agent started stays: deleting it is an answer of its own. */
    undoAll: () => answer("undo", undoable(), true),
  };
}

export type Review<Item extends Reviewable> = ReturnType<typeof createReview<Item>>;
