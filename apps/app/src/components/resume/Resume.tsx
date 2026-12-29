import type { JSX } from "@solidjs/web";
import { createEffect, createMemo, createSignal, For, onSettled, Show, untrack } from "solid-js";

import { prefersReducedMotion } from "../../lib/motion";
import type { Box } from "../../lib/pdf-marks";
import type { DrawnPage } from "../../lib/pdf-pages";
import { DrawingPage } from "../Skeleton";
import type { Drawing } from "./drawing";
import { type Part, samePart } from "./print-map";

/** The part being edited. `still`: it was picked on the page, which stays where it is. */
export type Target = Part & { still?: boolean };

/** Where the page target ends: past it with text left over, or on it. */
export type Cut = { after: number; state: "over" | "fits" };

export type ResumeProps = {
  drawing: Drawing;
  /** Says what the pages are of, for screen readers. */
  label: string;
  /** The page's words when there is nothing to print. */
  emptyText?: string;
  nothing?: boolean;
  cut?: Cut | null;
  /** The agents' marks on a page, from 0. A click on one is the mark's. */
  marks?: (page: number) => JSX.Element;
  /** The part being edited: a line in the margin beside its section, a tint on its entry. */
  target?: Target;
  /** A part was clicked. Without it, nothing on the page answers but the marks. */
  onOpen?: (part: Part) => void;
  /** What scrolls the pages, to bring the target into view. Its `picks` count asks again. */
  scroller?: () => HTMLElement | undefined;
  /** How much of the view something over the pages covers from the top, in pixels. */
  covered?: () => number;
  picks?: number;
};

const pct = (value: number) => `${value * 100}%`;

/** How far under the top of the view a part stops, and how much of one has to show, in pixels. */
const LEAD = 24;
const SEEN = 16;
/** A pointer that moved further between press and release was dragging. */
const STILL = 6;

/** Where text sits on a page, top to bottom: what the hatch of a page too many covers. */
const textSpan = (page: DrawnPage) => {
  const runs = page.runs.filter((run) => run.text.trim());
  if (runs.length === 0) return { top: "0%", height: "100%" };
  const top = Math.min(...runs.map((run) => run.top));
  const bottom = Math.max(...runs.map((run) => run.top + run.height));
  return { top: pct(top), height: pct(bottom - top) };
};

const place = (box: Box) => ({
  left: pct(box.left),
  top: pct(box.top),
  width: pct(box.width),
  height: pct(box.height),
});

/**
 * The resume as it prints: every page whole, at its real size where there is room. Past the page
 * target the text is hatched under a cut line; on it there is a green seam. In an editor it shows
 * what is being edited, scrolls to it when it is picked elsewhere, and opens what is clicked. The
 * same can be done from the list of sections, so the pages add nothing to Tab's way.
 */
export function Resume(props: ResumeProps) {
  let root: HTMLDivElement | undefined;
  const pages = () => props.drawing.pages();
  onSettled(() => {
    if (!root) return;
    const { drawing } = props;
    drawing.showAt(root.clientWidth);
    const observer = new ResizeObserver(([entry]) => {
      if (entry?.contentRect.width) drawing.showAt(entry.contentRect.width);
    });
    observer.observe(root);
    return () => observer.disconnect();
  });
  const { map } = untrack(() => props.drawing);

  // ── What is being edited ───────────────────────────────────────────────────────────────────
  const boxes = (part: Part | null | undefined) => (part && map()?.boxes(part)) || [];
  const section = createMemo(() => boxes(props.target && { section: props.target.section }));
  const entry = createMemo(() =>
    boxes(props.target?.item ? { ...props.target, line: undefined } : null)
  );
  const marginLine = () => {
    const print = props.drawing.of();
    return pct(((print?.margins?.[0] ?? 0) * 0.2) / (print?.pageSize?.[0] ?? 1));
  };

  /** Scrolls to the target, if it prints. */
  const bringIn = (how: "smooth" | "at once", onlyIfHidden = false) => {
    const { target } = props;
    const scroller = props.scroller?.();
    const on = boxes(target);
    if (!target || !scroller || !root || on.length === 0) return;
    const sheets = root.querySelectorAll(".sheet");
    const view = scroller.getBoundingClientRect();
    const cover = props.covered?.() ?? 0;
    const places = on.flatMap((box) => {
      const sheet = sheets[box.page]?.getBoundingClientRect();
      if (!sheet) return [];
      const top = sheet.top + box.top * sheet.height - view.top;
      return [{ top, bottom: top + box.height * sheet.height }];
    });
    const first = places[0];
    if (!first) return;
    const seen = places.some(
      ({ top, bottom }) => top < view.height - SEEN && bottom > cover + SEEN
    );
    if (onlyIfHidden && seen) return;
    scroller.scrollTo({
      top: target.section === "basics" ? 0 : scroller.scrollTop + first.top - cover - LEAD,
      behavior: how === "smooth" && !prefersReducedMotion() ? "smooth" : "instant",
    });
  };

  createEffect(
    () => ({ part: props.target, picks: props.picks }),
    ({ part, picks }, before) => {
      if (!part || part.still) return;
      const was = before?.part;
      const same = was?.section === part.section && before?.picks === picks;
      // Closing an entry or a line goes nowhere.
      const entered = Boolean(part.item) && part.item !== was?.item;
      const lined = Boolean(part.line) && part.line !== was?.line;
      if (same && !entered && !lined) return;
      requestAnimationFrame(() => bringIn("smooth", same && !entered));
    }
  );
  createEffect(
    () => props.drawing.of(),
    (print, before) => {
      // A picture kept from last time says nothing of where the parts are.
      const last = before?.blocks ? before : undefined;
      if (!print || (last && !print.own)) return;
      // Once the new pages are where the last ones were: that would take this back.
      requestAnimationFrame(() => bringIn("at once", Boolean(last)));
    }
  );

  // ── Pointing and clicking ──────────────────────────────────────────────────────────────────
  const [pointed, setPointed] = createSignal<Part | null>(null, { equals: samePart });
  const tint = createMemo(() => boxes(pointed()));
  let pressed = { x: 0, y: 0 };

  const under = (event: MouseEvent & { currentTarget: HTMLElement }, page: number) => {
    // A mark is over what it marks.
    if (!props.onOpen || (event.target as Element).closest(".marks")) return null;
    const sheet = event.currentTarget.getBoundingClientRect();
    const x = (event.clientX - sheet.left) / sheet.width;
    const y = (event.clientY - sheet.top) / sheet.height;
    return map()?.at(page, x, y) ?? null;
  };
  const open = (event: MouseEvent & { currentTarget: HTMLElement }, page: number) => {
    const dragged = Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) > STILL;
    const part = dragged ? null : under(event, page);
    if (part) props.onOpen?.(part);
  };

  const message = () => {
    if (props.drawing.failed()) return "The pages couldn’t be drawn. Reload the page to try again.";
    return props.nothing ? props.emptyText : undefined;
  };

  return (
    <div
      ref={(element) => {
        root = element;
      }}
      class="sheets"
      role="group"
      aria-label={props.label}
      aria-busy={pages().length === 0 && !message() ? "true" : "false"}
      data-still=""
    >
      <Show
        when={pages().length > 0}
        fallback={
          <div class={["sheet", "sheet--empty", { "sheet--drawing": !message() }]}>
            {message() ?? <DrawingPage />}
          </div>
        }
      >
        {/* By number, so that a redraw changes the canvas in a page that stays. */}
        <For each={pages()} keyed={(page) => page.number}>
          {(page, index) => {
            const over = () => props.cut?.state === "over" && index() >= props.cut.after;
            const here = (list: Box[]) => list.filter((box) => box.page === index());
            return (
              <>
                <Show when={over() && index() === props.cut?.after}>
                  <div class="cut-line" role="note">
                    Page {index()} ends here
                  </div>
                </Show>
                {/* biome-ignore lint/a11y/useKeyWithClickEvents: the list of sections does the same from the keyboard */}
                <div
                  class="sheet"
                  style={{ "aspect-ratio": `${page().width} / ${page().height}` }}
                  data-opens={pointed() ? "" : undefined}
                  onPointerDown={(event) => {
                    pressed = { x: event.clientX, y: event.clientY };
                  }}
                  onPointerMove={(event) => {
                    if (event.pointerType !== "touch") setPointed(under(event, index()));
                  }}
                  onPointerLeave={() => setPointed(null)}
                  onClick={(event) => open(event, index())}
                >
                  <div
                    class="sheet__canvas"
                    role="img"
                    aria-label={`Page ${index() + 1} of ${pages().length}`}
                  >
                    {page().canvas}
                  </div>
                  <Show when={over()}>
                    <div class="sheet__hatch" aria-hidden="true" style={textSpan(page())} />
                  </Show>
                  <For each={here(section())} keyed={false}>
                    {(box) => (
                      <div
                        class="sheet__here"
                        aria-hidden="true"
                        style={{
                          left: marginLine(),
                          top: pct(box().top),
                          height: pct(box().height),
                        }}
                      />
                    )}
                  </For>
                  <For each={here(entry())} keyed={false}>
                    {(box) => <div class="sheet__tint" aria-hidden="true" style={place(box())} />}
                  </For>
                  <For each={here(tint())} keyed={false}>
                    {(box) => (
                      <div
                        class="sheet__tint sheet__tint--pointed"
                        aria-hidden="true"
                        style={place(box())}
                      />
                    )}
                  </For>
                  {props.marks?.(index())}
                  <Show when={pages().length > 1}>
                    <span class="sheet__number" aria-hidden="true">
                      {index() + 1} / {pages().length}
                    </span>
                  </Show>
                </div>
              </>
            );
          }}
        </For>
        <Show when={props.cut?.state === "fits"}>
          <div class="seam" aria-hidden="true" />
        </Show>
      </Show>
    </div>
  );
}
