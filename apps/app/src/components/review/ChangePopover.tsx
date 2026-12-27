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
import { focusIsAdrift } from "../../lib/focus";
import { latestOf, reviewers, sentence } from "../../lib/review";
import type { ReviewItem } from "../../server/review";
import { Button } from "../Button";
import { Icon } from "../Icon";
import type { Review } from "./create-review";

const GAP = 8;
const EDGE = 8;

/** New wording for a line, over what the popover shows it as. */
export type LineEdit = NonNullable<ReviewItem["wording"]> & { text: string; seen: string[] };

/**
 * What one mark's or chip's changes did, with one Undo and one Keep for all of them. With several,
 * each can be undone by itself too. It opens beside the page a mark is on, so that nothing printed
 * is covered, or under or over the mark where there is no room for that.
 *
 * A popover in the top layer; a click outside or Escape closes it, and so does the last answer.
 * However it closes, focus goes back to the mark (or the next one, when the mark went).
 */
export function ChangePopover<Item extends ReviewItem>(props: {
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

  /** What is open, or was: closing, it fades with its words. */
  const shown = createMemo(
    (last?: ReturnType<typeof props.review.open>) => props.review.open() ?? last ?? null
  );
  const items = () => shown()?.items ?? [];
  /** The only change in it. */
  const only = () => (items().length === 1 ? items()[0] : undefined);
  const all = () => (only() ? "" : ` all ${items().length}`);

  const place = () => {
    const anchor = props.review.open()?.anchor;
    // An answer draws the marks anew. The popover then stays where it is, so that the next answer
    // is under the pointer and not wherever its mark is while the page is drawn.
    if (!element || !anchor?.isConnected) return;
    const { innerWidth, innerHeight } = window;
    const width = element.offsetWidth;
    element.style.maxHeight = "";
    tallest = Math.max(tallest, element.offsetHeight);
    const box = anchor.getBoundingClientRect();
    const sheet = anchor.closest(".sheet")?.getBoundingClientRect();
    let left = box.left;
    let top = box.top;
    if (sheet && sheet.right + GAP + width + EDGE <= innerWidth) left = sheet.right + GAP;
    else {
      const over = box.top - GAP - EDGE;
      const under = innerHeight - EDGE - GAP - box.bottom;
      const above = tallest > under && over > under;
      const height = Math.min(tallest, Math.max(over, under));
      top = above ? box.top - GAP - height : box.bottom + GAP;
      element.style.maxHeight = `${height}px`;
    }
    left = Math.max(EDGE, Math.min(left, innerWidth - width - EDGE));
    top = Math.max(EDGE, Math.min(top, innerHeight - tallest - EDGE));
    element.style.left = `${left}px`;
    element.style.top = `${top}px`;
  };

  createEffect(
    () => ({ open: props.review.open(), busy: props.review.busy() }),
    ({ open, busy }, before) => {
      if (!element) return;
      const was = before?.open;
      if (!open) {
        if (element.matches(":popover-open")) element.hidePopover();
        setDraft(null);
        if (was) props.review.focus.restore(element);
        return;
      }
      // The browser hides it on Escape before the state says so: opened again by then, it is new.
      const hidden = !element.matches(":popover-open");
      if (hidden) element.showPopover();
      const opening = hidden || was?.anchor !== open.anchor;
      if (opening) {
        tallest = 0;
        next = 0;
        setDraft(null);
        props.review.focus.from(open.anchor);
      }
      place();
      const gone = opening
        ? -1
        : was.items.findIndex(({ key }) => open.items.every((item) => item.key !== key));
      if (gone >= 0) next = gone;
      // Its buttons can't take focus while an answer is on its way.
      if (!opening && (busy || !focusIsAdrift())) return;
      // Never on an answer nobody chose: not on Keep, and on opening on none, as Enter may be down.
      const undos = element.querySelectorAll<HTMLElement>(".change-pop__undo");
      const to = opening ? element : undos[Math.min(next, undos.length - 1)];
      to?.focus({ preventScroll: opening });
    }
  );

  if (typeof window !== "undefined") {
    const follow = () => place();
    window.addEventListener("scroll", follow, { passive: true, capture: true });
    window.addEventListener("resize", follow);
    onCleanup(() => {
      window.removeEventListener("scroll", follow, { capture: true });
      window.removeEventListener("resize", follow);
      if (element?.matches(":popover-open")) element.hidePopover();
    });
  }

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
    if (await props.onEdit?.({ ...item.wording, text, seen: [item.after ?? ""] })) stopEdit();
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
                      onClick={() => void props.review.undo([item()])}
                    >
                      Undo
                    </Button>
                  </div>
                </Show>
                <Side label="Before" text={item().before} other={item().after} />
                {/* The page says it already where it has a mark. */}
                <Side
                  label="Now"
                  text={shown()?.marked ? null : item().after}
                  other={item().before}
                />
              </li>
            )}
          </For>
        </ul>
        <div class="change-pop__actions">
          <Button
            size="small"
            class={only() ? "change-pop__undo" : undefined}
            disabled={props.review.busy()}
            onClick={() => void props.review.undo(items())}
          >
            Undo{all()}
          </Button>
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
            disabled={props.review.busy()}
            onClick={() => void props.review.keep(items())}
          >
            Keep{all()}
          </Button>
        </div>
      </Show>
    </div>
  );
}

/** What one side says, under its name when there are two. */
function Side(props: { label: string; text: string | null; other: string | null }) {
  return (
    <Show when={props.text}>
      <div class="change-pop__was">
        <Show when={props.other}>
          <span class="change-pop__was-label">{props.label}</span>
        </Show>
        {props.text}
      </div>
    </Show>
  );
}
