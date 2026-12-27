import { createEffect, createSignal, createUniqueId, For, onCleanup, Show } from "solid-js";

import { timeAgo } from "../../lib/applications";
import { focusIsAdrift } from "../../lib/focus";
import { listWords } from "../../lib/review";
import type { ReviewItem } from "../../server/review";
import { Button } from "../Button";
import type { Review } from "./create-review";

const GAP = 8;
const EDGE = 8;

/**
 * What one mark's changes did, beside it: what was there before, with Undo and Keep for each. A
 * popover in the top layer; a click outside or Escape closes it, and so does the last answer. While
 * some are left, focus goes on to the next. However it closes, focus goes back to the mark (or the
 * next one, when the mark went).
 */
/** New wording for a line, over what the popover shows it as. */
export type LineEdit = NonNullable<ReviewItem["wording"]> & { text: string; seen: string[] };

export function ChangePopover<Item extends ReviewItem>(props: {
  review: Review<Item>;
  /** Saves new wording for a reworded line, where the page can. */
  onEdit?: (line: LineEdit) => Promise<boolean>;
}) {
  const labelId = createUniqueId();
  let element: HTMLDivElement | undefined;
  /** Where the change stood that was last answered here, and so where the next one is now. */
  let next = 0;

  const place = () => {
    const anchor = props.review.open()?.anchor;
    if (!element || !anchor) return;
    const height = element.offsetHeight;
    // An answer draws the marks anew. The popover then stays where it is, so that the next answer
    // is under the pointer and not wherever its mark is while the page is drawn.
    let { left, top } = element.getBoundingClientRect();
    if (anchor.isConnected) {
      const box = anchor.getBoundingClientRect();
      left = box.left + Math.min(40, box.width / 4);
      top = box.bottom + GAP;
      if (top + height > window.innerHeight - EDGE && box.top - GAP - height > EDGE) {
        top = box.top - GAP - height;
      }
    }
    left = Math.max(EDGE, Math.min(left, window.innerWidth - element.offsetWidth - EDGE));
    top = Math.max(EDGE, Math.min(top, window.innerHeight - height - EDGE));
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
        if (was) props.review.focus.restore(element);
        return;
      }
      // The browser hides it on Escape before the state says so: opened again by then, it is new.
      const hidden = !element.matches(":popover-open");
      if (hidden) element.showPopover();
      place();
      const opening = hidden || was?.anchor !== open.anchor;
      if (opening) props.review.focus.from(open.anchor);
      const gone = opening
        ? 0
        : was.items.findIndex(({ key }) => open.items.every((item) => item.key !== key));
      if (gone >= 0) next = gone;
      // Its buttons can't take focus while an answer is on its way.
      if (!opening && (busy || !focusIsAdrift())) return;
      const keeps = element.querySelectorAll<HTMLElement>("[data-autofocus]");
      keeps[Math.min(next, keeps.length - 1)]?.focus({ preventScroll: opening });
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

  return (
    <div
      ref={(node) => {
        element = node;
      }}
      class="change-pop"
      popover="auto"
      role="dialog"
      aria-labelledby={labelId}
      onToggle={(event: ToggleEvent) => {
        if (event.newState === "closed") props.review.close();
      }}
    >
      <For each={props.review.open()?.items ?? []} keyed={(item) => item.key}>
        {(item, index) => (
          <ChangeCard
            item={item()}
            labelId={index() === 0 ? labelId : undefined}
            marked={props.review.open()?.marked ?? false}
            review={props.review}
            onEdit={props.onEdit}
            onResize={place}
          />
        )}
      </For>
    </div>
  );
}

function ChangeCard<Item extends ReviewItem>(props: {
  item: Item;
  labelId?: string;
  marked: boolean;
  review: Review<Item>;
  onEdit?: (line: LineEdit) => Promise<boolean>;
  onResize: () => void;
}) {
  const fieldId = createUniqueId();
  const [editing, setEditing] = createSignal(false);
  const [draft, setDraft] = createSignal("");
  let card: HTMLElement | undefined;

  const startEdit = () => {
    setDraft(props.item.after ?? "");
    setEditing(true);
    queueMicrotask(() => {
      const box = card?.querySelector<HTMLTextAreaElement>("textarea");
      box?.focus();
      box?.select();
      props.onResize();
    });
  };
  const stopEdit = () => {
    setEditing(false);
    queueMicrotask(() => card?.querySelector<HTMLElement>("[data-edit]")?.focus());
  };
  const save = async () => {
    const { wording, after } = props.item;
    if (!wording || !draft().trim()) return;
    const line = { ...wording, text: draft(), seen: after === null ? [] : [after] };
    if (await props.onEdit?.(line)) stopEdit();
  };

  const sides = () => [
    { label: "Before", text: props.item.before },
    // The page says it already where it has a mark.
    { label: "Now", text: props.marked ? null : props.item.after },
  ];

  return (
    <section
      class="change-pop__change"
      ref={(node) => {
        card = node;
      }}
    >
      <p class="change-pop__meta" id={props.labelId}>
        <span class="change-pop__who">{listWords(props.item.who)}</span> {props.item.title}
        {" · "}
        <time datetime={props.item.at}>{timeAgo(props.item.at)}</time>
      </p>
      <Show
        when={editing()}
        fallback={
          <For each={sides()}>
            {(side) => (
              <Show when={side.text}>
                <div class="change-pop__was">
                  <span class="change-pop__was-label">{side.label}</span>
                  {side.text}
                </div>
              </Show>
            )}
          </For>
        }
      >
        <label class="visually-hidden" for={fieldId}>
          Wording for this application
        </label>
        <textarea
          id={fieldId}
          class="input textarea change-pop__edit"
          rows={3}
          value={draft()}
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
      </Show>
      <div class="change-pop__actions">
        <Show
          when={editing()}
          fallback={
            <>
              <Button
                size="small"
                disabled={props.review.busy()}
                onClick={() => void props.review.undo(props.item)}
              >
                Undo
              </Button>
              <Show when={props.onEdit && props.item.wording}>
                <Button
                  size="small"
                  variant="quiet"
                  data-edit
                  disabled={props.review.busy()}
                  onClick={startEdit}
                >
                  Edit
                </Button>
              </Show>
              <Button
                size="small"
                variant="primary"
                class="change-pop__keep"
                data-autofocus
                disabled={props.review.busy()}
                onClick={() => void props.review.keep(props.item)}
              >
                Keep
              </Button>
            </>
          }
        >
          <Button size="small" variant="quiet" onClick={stopEdit}>
            Cancel
          </Button>
          <Button
            size="small"
            variant="primary"
            class="change-pop__keep"
            busy={props.review.busy()}
            onClick={() => void save()}
          >
            Save
          </Button>
        </Show>
      </div>
    </section>
  );
}
