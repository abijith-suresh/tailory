import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  onCleanup,
  Show,
} from "solid-js";

import { timeAgo } from "../../lib/applications";
import { focusIsAdrift, isSecondClick, scrollerOf } from "../../lib/focus";
import { prefersReducedMotion } from "../../lib/motion";
import { latestOf, listWords, reviewers, sentence } from "../../lib/review";
import { OFF_PAGE, type Reviewable, START } from "../../lib/review-steps";
import type { ReviewItem } from "../../server/review";
import { Button } from "../Button";
import { Icon } from "../Icon";
import type { Review } from "./create-review";

const GAP = 8;
const EDGE = 8;
/** What it leaves at the end of the window, for the toast that can take the last answer back. */
const TOAST = 72;
/** The least it is squeezed to before it covers what it is about, in the size of the text. */
const LEAST = 12.5;
/** How far inside the view a change has to be to count as seen, in pixels. */
const CLEAR = 16;

/** New wording for a line, over what the popover shows it as. */
export type LineEdit = NonNullable<ReviewItem["wording"]> & { text: string; seen: string[] };

/**
 * Where the review bar ends, once the page has scrolled `further`: what is under it can't be seen,
 * and it is never covered. It goes up with the page until it sticks. In a short window it goes on up,
 * and this is where what stays over the page ends.
 */
const barEnd = (further = 0) => {
  const bar = document.querySelector(".stage-bar");
  const sticks = bar?.closest(".over-resume");
  if (!bar || !sticks) return 0;
  const scroller = scrollerOf(sticks);
  const edge = scroller === document.documentElement ? 0 : scroller.getBoundingClientRect().top;
  const { position, top } = getComputedStyle(sticks);
  const stuck = edge + (Number.parseFloat(top) || 0);
  if (position === "static") return stuck;
  const up = Math.min(further, Math.max(0, sticks.getBoundingClientRect().top - stuck));
  return bar.getBoundingClientRect().bottom - Math.max(0, up);
};

/**
 * What a step's changes did, with one Undo and one Keep for all of them. With several, each can be
 * undone by itself too. It opens beside the page, so that nothing printed is covered, or under or
 * over its mark where there is no room for that. An answer goes on to the next step.
 *
 * A popover in the top layer; a click outside or Escape closes it, and so does the last answer.
 * However it closes, focus goes back to the mark (or the next one, when the mark went). While it is
 * open, and nothing is being typed, the arrow keys step and K and U answer.
 */
export function ChangePopover<Item extends Reviewable>(props: {
  review: Review<Item>;
  /** Saves new wording for a reworded line, where the page can. */
  onEdit?: (line: LineEdit) => Promise<boolean>;
}) {
  const labelId = createUniqueId();
  const fieldId = createUniqueId();
  const [draft, setDraft] = createSignal<string | null>(null);
  let element: HTMLDivElement | undefined;
  /** Where the change stood that was last answered here, and so where the next one is now. */
  let next = 0;
  /** The most room it has needed since it opened, so that an answer doesn't move it. */
  let tallest = 0;
  /**
   * One of several was answered, which draws the page anew. It then stays where it is, so that the
   * next answer is under the pointer, until the person scrolls.
   */
  let pinned = false;
  /**
   * Where the page is scrolling to, to show the change. It opens where the change will be then: it
   * doesn't travel with the page, as a click on it could land beside it and close it.
   */
  let going: { scroller: Element; top: number } | null = null;
  /** How far it still has to go. */
  const further = () => (going ? going.top - going.scroller.scrollTop : 0);
  /** Where `anchor` is on the screen once the page has got there. */
  const boxOf = (anchor: Element) => {
    const box = anchor.getBoundingClientRect();
    box.y -= further();
    return box;
  };

  /** What is open, or was: closing, it fades with its words. */
  const shown = createMemo(
    (last?: ReturnType<typeof props.review.open>) => props.review.open() ?? last ?? null
  );
  const items = () => shown()?.items ?? [];
  /** The only change in it. */
  const only = () => (items().length === 1 ? items()[0] : undefined);
  const all = () => (only() ? "" : ` all ${items().length}`);
  /** Undoing the start deletes the application: its button says so, and no key does it. */
  const starts = () => shown()?.key === START;

  /** Where it fits next to the page, or null for a window with no room there. */
  const beside = (anchor: Element) => {
    const sheet = anchor.closest(".sheet")?.getBoundingClientRect();
    if (!element || !sheet) return null;
    const width = element.offsetWidth;
    if (sheet.right + GAP + width + EDGE <= window.innerWidth) return sheet.right + GAP;
    return sheet.left - GAP - width >= EDGE ? sheet.left - GAP - width : null;
  };
  /** The room over and under `box`, below what stays over the page. */
  const roomBy = (box: DOMRect, ceiling: number) => {
    const end = window.innerHeight - TOAST;
    return {
      over: Math.min(box.top, end) - GAP - ceiling,
      under: end - GAP - Math.max(box.bottom, ceiling),
    };
  };

  const place = () => {
    const open = props.review.open();
    const anchor = open && props.review.focus.markOf(open);
    if (!element || !anchor || pinned) return;
    const { innerWidth, innerHeight } = window;
    const width = element.offsetWidth;
    element.style.maxHeight = "";
    tallest = Math.max(tallest, element.offsetHeight);
    const ceiling = Math.max(EDGE, barEnd(further()) + GAP);
    const box = boxOf(anchor);
    const side = beside(anchor);
    let left = side ?? box.left;
    let top = box.top;
    if (side === null) {
      const { over, under } = roomBy(box, ceiling);
      const above = tallest > under && over > under;
      const text = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      const least = Math.min(LEAST * text, innerHeight - TOAST - ceiling);
      const height = Math.min(tallest, Math.max(over, under, least));
      top = above ? box.top - GAP - height : box.bottom + GAP;
      element.style.maxHeight = `${height}px`;
    }
    const height = Math.min(tallest, element.offsetHeight);
    left = Math.max(EDGE, Math.min(left, innerWidth - width - EDGE));
    top = Math.max(ceiling, Math.min(top, innerHeight - height - TOAST));
    element.style.left = `${left}px`;
    element.style.top = `${top}px`;
  };

  /**
   * Scrolls the page to the open change where it is out of view, or where there is too little room
   * over and under it to show what changed: then it goes up to the bar.
   */
  const reveal = (opening: boolean) => {
    const open = props.review.open();
    const anchor = open && props.review.focus.markOf(open);
    if (!anchor || pinned || anchor.closest(".stage-bar")) return;
    const scroller = scrollerOf(anchor);
    const page = scroller === document.documentElement;
    const top = Math.max(page ? 0 : scroller.getBoundingClientRect().top, barEnd());
    const bottom = page ? window.innerHeight : scroller.getBoundingClientRect().bottom;
    const box = boxOf(anchor);
    const room = bottom - top - CLEAR * 2;
    // The start of one that is taller than the view is enough.
    const end = Math.min(box.bottom, box.top + room);
    const seen = box.top >= top + CLEAR && end <= bottom - CLEAR;
    let by = seen ? 0 : box.top - top - Math.max(CLEAR, (room - Math.min(box.height, room)) / 3);
    if (element && opening && beside(anchor) === null) {
      box.y -= by;
      element.style.maxHeight = "";
      const { over, under } = roomBy(box, Math.max(EDGE, barEnd(further() + by) + GAP));
      if (Math.max(over, under) < element.offsetHeight)
        by += box.top - barEnd(Number.POSITIVE_INFINITY) - CLEAR;
    }
    if (by === 0) return;
    const furthest = scroller.scrollHeight - scroller.clientHeight;
    // A whole pixel, as the page stops on one: between two, what is placed by this would then move.
    const to = Math.round(Math.max(0, Math.min((going?.top ?? scroller.scrollTop) + by, furthest)));
    going = Math.abs(to - scroller.scrollTop) < 1 ? null : { scroller, top: to };
    scroller.scrollTo({
      top: to,
      behavior: prefersReducedMotion() ? "instant" : "smooth",
    });
  };

  createEffect(
    () => ({
      open: props.review.open(),
      shows: props.review.shows(),
      busy: props.review.busy(),
      // The marks are where these say, so a change to them moves what this is beside.
      steps: props.review.steps(),
    }),
    ({ open, shows, busy, steps }, before) => {
      if (!element) return;
      const was = before?.open;
      if (!open) {
        if (element.matches(":popover-open")) element.hidePopover();
        setDraft(null);
        if (was) props.review.focus.restore(element);
        return;
      }
      // The browser hides it on Escape before the state says so. Opened again by then, it is new;
      // any other change to the page leaves it closed.
      const hidden = !element.matches(":popover-open");
      if (hidden && was && shows === before.shows) return;
      if (hidden) element.showPopover();
      const has = (list: readonly Item[], { key }: Item) => list.some((item) => item.key === key);
      const opening = hidden || !was?.items.some((item) => has(open.items, item));
      const gone = opening ? -1 : (was?.items ?? []).findIndex((item) => !has(open.items, item));
      if (opening) {
        tallest = 0;
        next = 0;
        pinned = false;
        setDraft(null);
        const anchor = props.review.focus.markOf(open);
        if (anchor) props.review.focus.from(anchor);
      } else if (gone >= 0) {
        next = gone;
        pinned = true;
      }
      if (opening || steps !== before?.steps) reveal(opening);
      place();
      // Its buttons can't take focus while an answer is on its way.
      if (!opening && (busy || !focusIsAdrift())) return;
      // Never on an answer nobody chose: not on Keep, and on opening on none, as Enter may be down.
      const undos = element.querySelectorAll<HTMLElement>(".change-pop__undo");
      const to = opening ? element : (undos[Math.min(next, undos.length - 1)] ?? element);
      to.focus({ preventScroll: opening });
    }
  );

  /** What a key does while a change is open. Undefined for one that isn't the review's. */
  const keyAction = ({ key, repeat }: KeyboardEvent) => {
    const open = props.review.open();
    if (!open || !element?.matches(":popover-open")) return;
    if (key === "ArrowDown") return () => props.review.go(1);
    if (key === "ArrowUp") return () => props.review.go(-1);
    // Held down, a key would answer one change after another.
    if (repeat || props.review.busy()) return;
    if (key.toLowerCase() === "k") return () => void props.review.keep(open.items);
    if (key.toLowerCase() === "u" && !starts()) return () => void props.review.undo(open.items);
  };

  if (typeof window !== "undefined") {
    const follow = () => {
      if (Math.abs(further()) < 1) going = null;
      place();
    };
    // Got there, or was stopped on the way.
    const stop = () => {
      going = null;
      place();
    };
    const unpin = () => {
      pinned = false;
      going = null;
    };
    const onKey = (event: KeyboardEvent) => {
      const { target, defaultPrevented, altKey, ctrlKey, metaKey } = event;
      const field = (target as Element | null)?.closest?.("input, textarea, select");
      if (defaultPrevented || altKey || ctrlKey || metaKey || field) return;
      const act = keyAction(event);
      if (!act) return;
      event.preventDefault();
      act();
    };
    window.addEventListener("scroll", follow, { passive: true, capture: true });
    window.addEventListener("scrollend", stop, { capture: true });
    window.addEventListener("resize", follow);
    window.addEventListener("wheel", unpin, { passive: true });
    window.addEventListener("touchmove", unpin, { passive: true });
    window.addEventListener("keydown", onKey);
    onCleanup(() => {
      window.removeEventListener("scroll", follow, { capture: true });
      window.removeEventListener("scrollend", stop, { capture: true });
      window.removeEventListener("resize", follow);
      window.removeEventListener("wheel", unpin);
      window.removeEventListener("touchmove", unpin);
      window.removeEventListener("keydown", onKey);
      if (element?.matches(":popover-open")) element.hidePopover();
    });
  }

  /** An answer by click. The second of a double click would be to a change nobody has read. */
  const answer = (verdict: "keep" | "undo", chosen: readonly Item[]) => (event: MouseEvent) => {
    if (isSecondClick(event)) return;
    void props.review[verdict](chosen);
  };

  const startEdit = (item: Item) => {
    setDraft(item.after ?? "");
    queueMicrotask(() => {
      const box = element?.querySelector("textarea");
      box?.focus();
      box?.select();
      place();
    });
  };
  const stopEdit = () => {
    setDraft(null);
    queueMicrotask(() => element?.querySelector<HTMLElement>("[data-edit]")?.focus());
  };
  const save = async () => {
    const item = only();
    const text = draft();
    if (!item?.wording || !text?.trim()) return;
    const goOn = props.review.goOnFrom(items());
    if (await props.onEdit?.({ ...item.wording, text, seen: [item.after ?? ""] })) goOn();
  };

  return (
    <div
      ref={(node) => {
        element = node;
      }}
      class="change-pop"
      popover="auto"
      role="dialog"
      tabindex="-1"
      aria-labelledby={labelId}
      onKeyDown={(event) => {
        // Held down, Enter would answer one change after another.
        if (event.key === "Enter" && event.repeat) event.preventDefault();
      }}
      onToggle={(event: ToggleEvent) => {
        if (event.newState === "closed") props.review.close();
      }}
    >
      <div class="change-pop__head">
        <p class="change-pop__meta" id={labelId}>
          <b>{reviewers(items())}</b> {only()?.title}
          {" · "}
          <time datetime={latestOf(items())}>{timeAgo(latestOf(items()))}</time>
        </p>
        <Button
          variant="quiet"
          icon
          class="change-pop__close"
          aria-label="Close"
          onClick={() => element?.hidePopover()}
        >
          <Icon name="close" />
        </Button>
      </div>
      <Show
        when={draft() === null}
        fallback={
          <>
            <label class="visually-hidden" for={fieldId}>
              Wording for this application
            </label>
            <textarea
              id={fieldId}
              class="input textarea change-pop__edit"
              rows={3}
              value={draft() ?? ""}
              onInput={(event) => setDraft(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  void save();
                }
                if (event.key === "Escape") {
                  event.preventDefault();
                  event.stopPropagation();
                  stopEdit();
                }
              }}
            />
            <div class="change-pop__actions">
              <Button size="small" variant="quiet" onClick={stopEdit}>
                Cancel
              </Button>
              <Button
                size="small"
                variant="primary"
                busy={props.review.busy()}
                onClick={() => void save()}
              >
                Save
              </Button>
            </div>
          </>
        }
      >
        <ul class="change-pop__list">
          <For each={items()} keyed={(item) => item.key}>
            {(item) => (
              <li class="change-pop__change">
                <Show when={!only()}>
                  <div class="change-pop__title">
                    <span>{sentence(item().title)}</span>
                    <Button
                      size="small"
                      variant="quiet"
                      class="change-pop__undo"
                      disabled={props.review.busy()}
                      onClick={(event) => answer("undo", [item()])(event)}
                    >
                      Undo
                    </Button>
                  </div>
                </Show>
                <NewFacts facts={item().facts} />
                <Side label="Before" text={item().before} other={item().after} />
                {/* The page says it already where it has a mark, unless it is too small to read. */}
                <Side
                  label="Now"
                  text={item().after}
                  other={item().before}
                  printed={shown()?.key !== OFF_PAGE}
                />
              </li>
            )}
          </For>
        </ul>
        <div class="change-pop__actions">
          <Show
            when={!starts()}
            fallback={
              <Button
                size="small"
                variant="danger"
                disabled={props.review.busy()}
                onClick={(event) => answer("undo", items())(event)}
              >
                Delete application
              </Button>
            }
          >
            <Button
              size="small"
              class={only() ? "change-pop__undo" : undefined}
              title="Undo (U)"
              aria-keyshortcuts="U"
              disabled={props.review.busy()}
              onClick={(event) => answer("undo", items())(event)}
            >
              Undo{all()}
            </Button>
          </Show>
          <Show when={props.onEdit && only()?.wording && only()}>
            {(item) => (
              <Button
                size="small"
                variant="quiet"
                data-edit
                disabled={props.review.busy()}
                onClick={() => startEdit(item())}
              >
                Edit
              </Button>
            )}
          </Show>
          <Button
            size="small"
            variant="primary"
            title="Keep (K)"
            aria-keyshortcuts="K"
            disabled={props.review.busy()}
            onClick={(event) => answer("keep", items())(event)}
          >
            Keep{all()}
          </Button>
        </div>
      </Show>
    </div>
  );
}

/** More than this many are counted. */
const TOLD = 4;

/** What a change states that the profile didn't have: the thing to check before keeping it. */
function NewFacts(props: { facts: readonly string[] }) {
  const told = () => {
    const rest = props.facts.length - TOLD;
    return listWords([...props.facts.slice(0, TOLD), ...(rest > 0 ? [`${rest} more`] : [])]);
  };
  return (
    <Show when={props.facts.length > 0}>
      <p class="change-pop__fact">
        <b>{props.facts.length === 1 ? "New fact:" : "New facts:"}</b> {told()}
      </p>
    </Show>
  );
}

/** What one side says, under its name when there are two. */
function Side(props: {
  label: string;
  text: string | null;
  other: string | null;
  /** The page has it too, which is enough where the page can be read. */
  printed?: boolean;
}) {
  return (
    <Show when={props.text}>
      <div class={["change-pop__was", { "change-pop__was--printed": Boolean(props.printed) }]}>
        <Show when={props.other}>
          <span class="change-pop__was-label">{props.label}</span>
        </Show>
        {props.text}
      </div>
    </Show>
  );
}
