import { createEffect, createMemo, createSignal, For, onSettled, Show } from "solid-js";

import { type Box, joinMarks, type Mark, type MarkPlace } from "../../lib/pdf-marks";
import { listWords } from "../../lib/review";
import type { PlacedItem } from "../../server/application-page";
import { Icon } from "../Icon";
import type { Review } from "../review/create-review";
import { markKeys } from "../review/mark-focus";

/** A change and where it landed on the pages. */
export type PlacedMark = { item: PlacedItem; place: MarkPlace };

/** The least a mark takes up under a pointer, in pixels. The marks' styles say the same. */
const REACH = { fine: 24, coarse: 44 };

const pct = (value: number) => `${value * 100}%`;

const boxStyle = (box: Box) => ({
  left: pct(box.left),
  top: pct(box.top),
  width: pct(box.width),
  height: pct(box.height),
});

/** What a mark's button says to a screen reader. */
const markLabel = (items: readonly PlacedItem[]) => {
  const said = items.map((item) => `${listWords(item.who)} ${item.label}`);
  return said.length === 1 ? said[0] : `${said.length} changes: ${said.join("; ")}`;
};

/**
 * The agents' marks on one page: changed lines highlighted with a bar in the margin, and a scissors
 * tab in the margin where something was left out, one for everything at the same spot. Each mark is
 * one button (its first line); the rest of its lines open the same popover on a click or tap.
 */
export function MarkLayer(props: {
  page: number;
  marks: readonly PlacedMark[];
  /** The text's left edge, as a fraction of the page: the margin marks sit just left of it. */
  textLeft: number;
  review: Review<PlacedItem>;
}) {
  let layer: HTMLDivElement | undefined;
  // How much of the page a pointer needs, which grows as the page gets smaller.
  const [reach, setReach] = createSignal(0);
  onSettled(() => {
    if (!layer) return;
    const { clientHeight } = layer;
    const pointer = window.matchMedia("(pointer: coarse)").matches ? "coarse" : "fine";
    setReach(REACH[pointer] / clientHeight);
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setReach(REACH[pointer] / entry.contentRect.height);
    });
    observer.observe(layer);
    return () => observer.disconnect();
  });

  /** The marks on this page. A line that began on the page before has its button there. */
  const here = createMemo(() =>
    joinMarks(props.marks, reach()).flatMap(({ items, place }) => {
      if (place.kind === "point") {
        return place.page === props.page
          ? [{ items, boxes: [], begins: true, top: place.top }]
          : [];
      }
      const boxes = place.boxes.filter((box) => box.page === props.page);
      const top = Math.min(...boxes.map((box) => box.top));
      return boxes.length > 0 ? [{ items, boxes, begins: boxes[0] === place.boxes[0], top }] : [];
    })
  );

  // Every redraw makes new buttons, so focus that was on one finds its way back.
  createEffect(
    () => (props.review.open() ? null : here()),
    (shown) => {
      if (shown) props.review.focus.restore();
    }
  );

  const active = ({ items }: Pick<Mark<PlacedItem>, "items">) =>
    props.review.open()?.items[0]?.key === items[0]?.key;
  const open =
    ({ items }: Pick<Mark<PlacedItem>, "items">) =>
    (event: MouseEvent & { currentTarget: HTMLElement }) => {
      event.stopPropagation();
      props.review.toggle({ items, anchor: event.currentTarget, marked: true });
    };

  return (
    <div
      class="marks"
      style={{ "--text-left": pct(props.textLeft) }}
      ref={(element) => {
        layer = element;
      }}
    >
      {/* Room to tap around each line, under every line's own box so that it never covers one. */}
      <For each={here()}>
        {(mark) => (
          <For each={mark.boxes}>
            {(box) => (
              <span
                class="mark-reach"
                aria-hidden="true"
                style={boxStyle(box)}
                onClick={open(mark)}
              />
            )}
          </For>
        )}
      </For>
      <For each={here()}>
        {(mark) => {
          const button = {
            type: "button",
            "aria-label": markLabel(mark.items),
            "aria-haspopup": "dialog",
            "data-mark": markKeys(mark.items),
            onClick: open(mark),
          } as const;
          const expanded = () => (active(mark) ? "true" : "false");
          if (mark.boxes.length === 0) {
            return (
              <button
                {...button}
                class={[
                  "mark-cut",
                  { "is-active": active(mark), "mark-cut--many": mark.items.length > 1 },
                ]}
                style={{ top: pct(mark.top) }}
                aria-expanded={expanded()}
              >
                <Icon name="scissors" />
                <Show when={mark.items.length > 1}>{mark.items.length}</Show>
              </button>
            );
          }
          const bottom = Math.max(...mark.boxes.map((box) => box.top + box.height));
          return (
            <>
              <span
                class={["mark-bar", { "is-active": active(mark) }]}
                aria-hidden="true"
                style={{ top: pct(mark.top), height: pct(bottom - mark.top) }}
              />
              <For each={mark.boxes}>
                {(box, index) =>
                  mark.begins && index() === 0 ? (
                    <button
                      {...button}
                      class={["mark-line", { "is-active": active(mark) }]}
                      style={boxStyle(box)}
                      aria-expanded={expanded()}
                    />
                  ) : (
                    <span
                      class={["mark-line", { "is-active": active(mark) }]}
                      aria-hidden="true"
                      style={boxStyle(box)}
                      onClick={open(mark)}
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
