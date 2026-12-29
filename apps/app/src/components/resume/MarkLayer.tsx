import { createMemo, createSignal, For, onSettled, Show } from "solid-js";

import { type Box, joinMarks, startOf } from "../../lib/pdf-marks";
import { describeChanges } from "../../lib/review";
import type { Reviewable, Step } from "../../lib/review-steps";
import { Icon } from "../Icon";
import type { Review } from "../review/create-review";
import { markKeys } from "../review/mark-focus";

/** The least a mark takes up under a pointer, in pixels. The marks' styles say the same. */
const REACH = { fine: 24, coarse: 44 };

const pct = (value: number) => `${value * 100}%`;

const boxStyle = (box: Box) => ({
  left: pct(box.left),
  top: pct(box.top),
  width: pct(box.width),
  height: pct(box.height),
});

const downStyle = ({ top, height }: Pick<Box, "top" | "height">) => ({
  top: pct(top),
  height: pct(height),
});

/** A mark as it shows on this page. */
type Shown<Item> = {
  key: string;
  steps: Step<Item>[];
  lines: Box[];
  blocks: Box[];
  cut: number | null;
  /** It starts on this page, which has its button. Elsewhere only a pointer opens it. */
  begins: boolean;
};

/**
 * The agents' marks on one page: changed lines highlighted with a bar in the margin, a bar beside
 * an entry that is new, and a scissors tab where something was left out or removed, which draws a
 * line across the page at the gap while its change is open. Each mark is
 * one button, where it starts; the rest of it opens the same popover on a click or tap. A click in
 * a new entry's text is still the entry's: only the bar beside it is the mark's.
 */
export function MarkLayer<Item extends Reviewable>(props: {
  page: number;
  review: Review<Item>;
  /** The text's left edge, as a fraction of the page: the margin marks sit just left of it. */
  textLeft: number;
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

  const here = createMemo(() => {
    const placed = props.review
      .steps()
      .filter(({ places }) => places.length > 0)
      .map((step) => ({ item: step, places: step.places }));
    return joinMarks(placed, reach()).flatMap(({ items: steps, places }): Shown<Item>[] => {
      const boxes = (kind: "line" | "block") =>
        places.flatMap((place) =>
          place.kind === kind ? place.boxes.filter(({ page }) => page === props.page) : []
        );
      const [lines, blocks] = [boxes("line"), boxes("block")];
      const cut = places.find((place) => place.kind === "point" && place.page === props.page);
      const [first] = places;
      if (!first || (lines.length === 0 && blocks.length === 0 && !cut)) return [];
      return [
        {
          key: steps[0]?.key ?? "",
          steps,
          lines,
          blocks,
          cut: cut ? startOf(cut).top : null,
          begins: startOf(first).page === props.page,
        },
      ];
    });
  });

  /** Where on this page something was that the open change left out or removed. */
  const gaps = () =>
    (props.review.open()?.places ?? []).flatMap((place) =>
      place.kind === "point" && place.page === props.page ? place.top : []
    );

  /** Opens the change a mark is for. Again on one that stands for several opens the next. */
  const openIn = (steps: readonly Step<Item>[]) => {
    const at = steps.findIndex(({ key }) => key === props.review.open()?.key);
    const step = steps[(at + 1) % steps.length];
    if (step) props.review.toggle(step);
  };

  return (
    <div
      class="marks"
      style={{ "--text-left": pct(props.textLeft) }}
      ref={(element) => {
        layer = element;
      }}
    >
      <For each={gaps()} keyed={false}>
        {(top) => <span class="mark-gap" aria-hidden="true" style={{ top: pct(top()) }} />}
      </For>
      {/* Room to tap around each line, under every line's own box so that it never covers one. */}
      <For each={here()} keyed={(mark) => mark.key}>
        {(mark) => (
          <For each={mark().lines} keyed={false}>
            {(box) => (
              <span
                class="mark-reach"
                aria-hidden="true"
                style={boxStyle(box())}
                onClick={() => openIn(mark().steps)}
              />
            )}
          </For>
        )}
      </For>
      {/* By key, so that a redraw moves a mark and doesn't take focus off it. */}
      <For each={here()} keyed={(mark) => mark.key}>
        {(mark) => {
          const items = () => mark().steps.flatMap((step) => step.items);
          const active = () => mark().steps.some(({ key }) => key === props.review.open()?.key);
          const open = () => openIn(mark().steps);
          /** The button where the mark starts, and a plain target for the rest of it. */
          const Target = (own: { class: string; box: Record<string, string>; first: boolean }) => (
            <Show
              when={own.first && mark().begins}
              fallback={
                <span
                  class={[own.class, { "is-active": active() }]}
                  aria-hidden="true"
                  style={own.box}
                  onClick={open}
                />
              }
            >
              <button
                type="button"
                class={[own.class, { "is-active": active() }]}
                style={own.box}
                aria-label={describeChanges(items())}
                aria-haspopup="dialog"
                aria-expanded={active() ? "true" : "false"}
                data-mark={markKeys(items())}
                onClick={open}
              />
            </Show>
          );
          const span = () => {
            const top = Math.min(...mark().lines.map((box) => box.top));
            const bottom = Math.max(...mark().lines.map((box) => box.top + box.height));
            return { top, height: bottom - top };
          };
          return (
            <>
              <Show when={mark().lines.length > 0}>
                <span
                  class={["mark-bar", { "is-active": active() }]}
                  aria-hidden="true"
                  style={downStyle(span())}
                />
              </Show>
              <For each={mark().blocks} keyed={false}>
                {(box, index) => (
                  <>
                    <span
                      class={["mark-wash", { "is-active": active() }]}
                      aria-hidden="true"
                      style={boxStyle(box())}
                    />
                    <Target class="mark-block" box={downStyle(box())} first={index === 0} />
                  </>
                )}
              </For>
              <For each={mark().lines} keyed={false}>
                {(box, index) => (
                  <Target
                    class="mark-line"
                    box={boxStyle(box())}
                    first={index === 0 && mark().blocks.length === 0}
                  />
                )}
              </For>
              <Show when={mark().cut !== null}>
                <button
                  type="button"
                  class={[
                    "mark-cut",
                    { "is-active": active(), "mark-cut--many": items().length > 1 },
                  ]}
                  style={{ top: pct(mark().cut ?? 0) }}
                  aria-label={describeChanges(items())}
                  aria-haspopup="dialog"
                  aria-expanded={active() ? "true" : "false"}
                  data-mark={markKeys(items())}
                  onClick={open}
                >
                  <Icon name="scissors" />
                  <Show when={items().length > 1}>{items().length}</Show>
                </button>
              </Show>
            </>
          );
        }}
      </For>
    </div>
  );
}
