import type { JSX } from "@solidjs/web";
import { For, Show } from "solid-js";

import type { DrawnPage } from "../../lib/pdf-pages";

type ResumeSheetsProps = {
  pages: readonly DrawnPage[];
  /** Says what the pages are of, for screen readers. */
  label: string;
  /** Dims the pages while a newer version is on its way. */
  stale?: boolean;
  pageTarget: number | null;
  fits: boolean;
  linesOver: number;
  /** Shown while the first drawing is under way, or when it failed. */
  placeholder?: string;
  /** Drawn over each page: the agent's marks. */
  overlay?: (page: DrawnPage, index: number) => JSX.Element;
  /** Sits on the cut line when the resume runs over: Tighten to fit. */
  cutAction?: JSX.Element;
};

/** Where text sits on a page, top and bottom, as fractions: what an overflow hatch covers. */
const textSpan = (page: DrawnPage) => {
  let top = 1;
  let bottom = 0;
  for (const run of page.runs) {
    if (!run.text.trim()) continue;
    top = Math.min(top, run.top);
    bottom = Math.max(bottom, run.top + run.height);
  }
  return bottom > top ? { top, bottom } : { top: 0, bottom: 1 };
};

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/**
 * The resume as it prints, page by page: each page the canvas pdf.js drew, with whatever the
 * screen marks on it. Past the page target, a dashed cut line where the last page ends and the
 * text that runs over hatched; on target, a quiet green seam under the last page.
 */
export function ResumeSheets(props: ResumeSheetsProps) {
  const over = (index: number) =>
    props.pageTarget !== null && !props.fits && index >= props.pageTarget;

  return (
    <div
      class={["sheets", { "sheets--stale": Boolean(props.stale) }]}
      role="group"
      aria-label={props.label}
      aria-busy={props.stale ? "true" : "false"}
    >
      <Show
        when={props.pages.length > 0}
        fallback={<div class="sheet sheet--empty">{props.placeholder ?? "Drawing the pages…"}</div>}
      >
        <For each={props.pages}>
          {(page, index) => (
            <>
              <Show when={props.pageTarget !== null && !props.fits && index() === props.pageTarget}>
                <div class="cut-line" role="note">
                  <span class="cut-line__label">
                    {`Page ${props.pageTarget} ends here · ${plural(props.linesOver, "line")} over`}
                  </span>
                  {props.cutAction}
                </div>
              </Show>
              <div
                class={["sheet", { "sheet--over": over(index()) }]}
                style={{ "aspect-ratio": `${page.width} / ${page.height}` }}
              >
                <div
                  class="sheet__canvas"
                  role="img"
                  aria-label={`Page ${index() + 1} of ${props.pages.length}`}
                >
                  {page.canvas}
                </div>
                <Show when={over(index())}>
                  <div
                    class="sheet__hatch"
                    aria-hidden="true"
                    style={{
                      top: `${textSpan(page).top * 100}%`,
                      height: `${(textSpan(page).bottom - textSpan(page).top) * 100}%`,
                    }}
                  />
                </Show>
                {props.overlay?.(page, index())}
              </div>
            </>
          )}
        </For>
        <Show when={props.pageTarget !== null && props.fits}>
          <p class="seam">
            <span>{`Fits on ${plural(props.pageTarget ?? 0, "page")}`}</span>
          </p>
        </Show>
      </Show>
    </div>
  );
}
