import { createEffect, createSignal, createUniqueId, For, onCleanup, Show } from "solid-js";

import { timeAgo } from "../../lib/applications";
import { focusIsAdrift } from "../../lib/focus";
import type { MarkPlace } from "../../lib/pdf-marks";
import type { ChangeMark } from "../../server/application-page";
import { Button } from "../Button";
import { Icon } from "../Icon";

/** A mark and where it landed on the pages. */
export type PlacedMark = { mark: ChangeMark; place: NonNullable<MarkPlace> };

const pct = (value: number) => `${value * 100}%`;

const preview = (text: string) => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > 80 ? `${flat.slice(0, 79)}…` : flat;
};

/** What a mark's button says to a screen reader. */
export const markLabel = (mark: ChangeMark) =>
  mark.kind === "reword"
    ? `${mark.who} reworded: ${preview(mark.newText)}`
    : `${mark.who} left out: ${preview(mark.text)}`;

type MarkLayerProps = {
  page: number;
  marks: readonly PlacedMark[];
  /** The text's left edge, as a fraction of the page: the margin marks sit just left of it. */
  textLeft: number;
  /** The mark whose popover is open. */
  active: string | null;
  onOpen: (mark: ChangeMark, anchor: HTMLElement) => void;
};

/**
 * The agent's marks on one page: reworded lines highlighted with a bar in the margin, and a
 * scissors tab in the margin where something was left out. Each mark is one button (its first
 * line); the rest of its lines open the same popover on a click or tap.
 */
export function MarkLayer(props: MarkLayerProps) {
  const onPage = () =>
    props.marks.filter((placed) =>
      placed.place.kind === "line"
        ? placed.place.boxes.some((box) => box.page === props.page)
        : placed.place.page === props.page
    );

  return (
    <div class="marks" style={{ "--text-left": pct(props.textLeft) }}>
      <For each={onPage()}>
        {(placed) => {
          const open = (event: MouseEvent & { currentTarget: HTMLElement }) => {
            event.stopPropagation();
            props.onOpen(placed.mark, event.currentTarget);
          };
          const active = () => props.active === placed.mark.key;
          const place = placed.place;
          if (place.kind === "point") {
            return (
              <button
                type="button"
                class={["mark-cut", { "is-active": active() }]}
                style={{ top: pct(place.top) }}
                aria-label={markLabel(placed.mark)}
                aria-haspopup="dialog"
                aria-expanded={active() ? "true" : "false"}
                data-mark={placed.mark.key}
                onClick={open}
              >
                <Icon name="scissors" />
              </button>
            );
          }
          const boxes = place.boxes.filter((box) => box.page === props.page);
          const first = place.boxes[0]?.page === props.page;
          const top = Math.min(...boxes.map((box) => box.top));
          const bottom = Math.max(...boxes.map((box) => box.top + box.height));
          return (
            <>
              <span
                class={["mark-bar", { "is-active": active() }]}
                aria-hidden="true"
                style={{ top: pct(top), height: pct(bottom - top) }}
              />
              <For each={boxes}>
                {(box, index) =>
                  first && index() === 0 ? (
                    <button
                      type="button"
                      class={["mark-line", { "is-active": active() }]}
                      style={{
                        left: pct(box.left),
                        top: pct(box.top),
                        width: pct(box.width),
                        height: pct(box.height),
                      }}
                      aria-label={markLabel(placed.mark)}
                      aria-haspopup="dialog"
                      aria-expanded={active() ? "true" : "false"}
                      data-mark={placed.mark.key}
                      onClick={open}
                    />
                  ) : (
                    <span
                      class={["mark-line", { "is-active": active() }]}
                      aria-hidden="true"
                      style={{
                        left: pct(box.left),
                        top: pct(box.top),
                        width: pct(box.width),
                        height: pct(box.height),
                      }}
                      onClick={open}
                    />
                  )
                }
              </For>
            </>
          );
        }}
      </For>
    </div>
  );
}

/** Where focus goes once a mark's popover closes. See `createMarkFocus`. */
export type MarkFocus = ReturnType<typeof createMarkFocus>;

/**
 * Puts focus back on a mark once its popover closes: the mark it opened from, else (when Keep or
 * Undo took that mark away) the next mark on the page, else the one before. The marks are drawn
 * again whenever the view reloads, so it goes by key, and `restore` runs again after each redraw.
 * It only takes focus that nothing else holds, and lets go once the person clicks somewhere.
 */
export function createMarkFocus() {
  let target: { key: string; order: string[] } | null = null;
  const marks = () => [...document.querySelectorAll<HTMLElement>("button[data-mark]")];

  if (typeof window !== "undefined") {
    const letGo = () => {
      target = null;
    };
    document.addEventListener("pointerdown", letGo, true);
    onCleanup(() => document.removeEventListener("pointerdown", letGo, true));
  }

  return {
    /** A popover opened from this mark. */
    from(anchor: HTMLElement) {
      const key = anchor.dataset.mark;
      target = key ? { key, order: marks().map((mark) => mark.dataset.mark ?? "") } : null;
    },
    /** Focuses the mark, or its nearest neighbour, if focus is adrift (or still in `within`). */
    restore(within?: Element | null) {
      if (!target || !focusIsAdrift(within)) return;
      const { key, order } = target;
      const at = order.indexOf(key);
      const tries = [key, ...order.slice(at + 1), ...order.slice(0, Math.max(at, 0)).reverse()];
      for (const candidate of tries) {
        const mark = marks().find((element) => element.dataset.mark === candidate);
        if (mark) {
          mark.focus();
          return;
        }
      }
    },
  };
}

type ChangePopoverProps = {
  open: { mark: ChangeMark; anchor: HTMLElement } | null;
  /** An action is under way; the buttons wait. */
  busy: boolean;
  onClose: () => void;
  onUndo: (mark: ChangeMark) => void;
  onKeep: (mark: ChangeMark) => void;
  /** Saves new wording for a reworded line, for this application only. */
  onEdit: (mark: ChangeMark & { kind: "reword" }, text: string) => Promise<boolean>;
  /** Where focus goes when it closes. */
  focus: MarkFocus;
};

const GAP = 8;
const EDGE = 8;

/**
 * What one mark changed, beside it: the old wording (or what was left out), with Undo, Edit and
 * Keep. A popover in the top layer; a click outside or Escape closes it. However it closes, focus
 * goes back to the mark (or the next one, when the mark went), and Cancel goes back to Edit.
 */
export function ChangePopover(props: ChangePopoverProps) {
  const titleId = createUniqueId();
  const [editing, setEditing] = createSignal(false);
  const [draft, setDraft] = createSignal("");
  let element: HTMLDivElement | undefined;

  const place = () => {
    const anchor = props.open?.anchor;
    if (!element || !anchor?.isConnected) return;
    const box = anchor.getBoundingClientRect();
    const width = element.offsetWidth;
    const height = element.offsetHeight;
    let left = box.left + Math.min(40, box.width / 4);
    left = Math.max(EDGE, Math.min(left, window.innerWidth - width - EDGE));
    let top = box.bottom + GAP;
    if (top + height > window.innerHeight - EDGE && box.top - GAP - height > EDGE) {
      top = box.top - GAP - height;
    }
    element.style.left = `${left}px`;
    element.style.top = `${top}px`;
  };

  createEffect(
    () => props.open,
    (open, was) => {
      if (!element) return;
      setEditing(false);
      if (!open) {
        if (element.matches(":popover-open")) element.hidePopover();
        if (was) props.focus.restore(element);
        return;
      }
      props.focus.from(open.anchor);
      if (!element.matches(":popover-open")) element.showPopover();
      place();
      element.querySelector<HTMLElement>("[data-autofocus]")?.focus({ preventScroll: true });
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

  const mark = () => props.open?.mark ?? null;

  const startEdit = (current: ChangeMark & { kind: "reword" }) => {
    setDraft(current.newText);
    setEditing(true);
    queueMicrotask(() => {
      const box = element?.querySelector<HTMLTextAreaElement>("textarea");
      box?.focus();
      box?.select();
      place();
    });
  };

  const stopEdit = () => {
    setEditing(false);
    queueMicrotask(() => element?.querySelector<HTMLElement>("[data-edit]")?.focus());
  };

  const save = async (current: ChangeMark & { kind: "reword" }) => {
    if (await props.onEdit(current, draft())) setEditing(false);
  };

  return (
    <div
      ref={(node) => {
        element = node;
      }}
      class="change-pop"
      popover="auto"
      role="dialog"
      aria-labelledby={titleId}
      onToggle={(event: ToggleEvent) => {
        if (event.newState === "closed" && props.open) props.onClose();
      }}
    >
      <Show when={mark()}>
        {(current) => (
          <>
            <p class="change-pop__meta" id={titleId}>
              <span class="change-pop__who">{current().who}</span>
              {current().kind === "reword" ? " reworded this" : " left this out"}
              {" · "}
              <time datetime={current().at}>{timeAgo(current().at)}</time>
            </p>
            <Show
              when={current().kind === "reword" && editing() ? current() : null}
              fallback={
                <div class="change-pop__was">
                  <span class="change-pop__was-label">
                    {current().kind === "reword"
                      ? "Before"
                      : (current() as ChangeMark & { kind: "leave-out" }).what}
                  </span>
                  {current().kind === "reword"
                    ? (current() as ChangeMark & { kind: "reword" }).oldText
                    : (current() as ChangeMark & { kind: "leave-out" }).text}
                </div>
              }
            >
              <label class="visually-hidden" for={`${titleId}-edit`}>
                Wording for this application
              </label>
              <textarea
                id={`${titleId}-edit`}
                class="input textarea change-pop__edit"
                rows={3}
                value={draft()}
                onInput={(event) => setDraft(event.currentTarget.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    void save(current() as ChangeMark & { kind: "reword" });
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
                      disabled={props.busy}
                      onClick={() => props.onUndo(current())}
                    >
                      {current().kind === "reword" ? "Undo" : "Put it back"}
                    </Button>
                    <Show when={current().kind === "reword"}>
                      <Button
                        size="small"
                        variant="quiet"
                        data-edit
                        disabled={props.busy}
                        onClick={() => startEdit(current() as ChangeMark & { kind: "reword" })}
                      >
                        Edit
                      </Button>
                    </Show>
                    <Button
                      size="small"
                      variant="primary"
                      class="change-pop__keep"
                      data-autofocus
                      disabled={props.busy}
                      onClick={() => props.onKeep(current())}
                    >
                      {current().changeLines > 1
                        ? `Keep all ${current().changeLines}`
                        : current().kind === "reword"
                          ? "Keep"
                          : "Leave it out"}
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
                  busy={props.busy}
                  onClick={() => void save(current() as ChangeMark & { kind: "reword" })}
                >
                  Save
                </Button>
              </Show>
            </div>
            <Show when={current().changeLines > 1 && !editing()}>
              <p class="change-pop__note">
                {`Undo puts back this line. Keep keeps all ${current().changeLines} from this change.`}
              </p>
            </Show>
          </>
        )}
      </Show>
    </div>
  );
}
