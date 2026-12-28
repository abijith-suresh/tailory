import type { JSX } from "@solidjs/web";
import { createEffect, createMemo, createSignal, For, onCleanup, Show, untrack } from "solid-js";

import { prefersReducedMotion } from "../../lib/motion";
import { decodeBase64, loadPdfJs } from "../../lib/pdf";
import type { PrintedPreview } from "../../server/render";
import { Button } from "../Button";
import { Icon } from "../Icon";
import { DrawingPage } from "../Skeleton";
import { type PreviewTarget, type Region, regionsFor, type TextLine } from "./regions";
import { PreviewClose, useSectionPicks } from "./SectionEditor";

// The section editor's preview: the PDF the server printed, the same file a download gives,
// drawn page by page with pdf.js. It scrolls to the section the editor shows and tints the entry
// being edited, using where the printer put each block (see PrintedPreview) and where the text
// lines fall on each page.

type Zoom = "whole" | "close";

/** A4 at 96 CSS px per inch: the page at its real size. Close up never goes past it. */
const REAL_WIDTH = 794;
const GUTTER = 24;

type DrawnPage = { canvas: HTMLCanvasElement; lines: TextLine[] };

// Drawn at 1.5 times the page's size in points, twice that on high-density screens, and scaled to
// the column by CSS, as the Application preview does.
const scale = () => 1.5 * Math.min(Math.max(window.devicePixelRatio || 1, 1), 2);

/** Draws every page to a canvas, and reads where each line of text sits, in points. */
async function draw(pdf: string): Promise<DrawnPage[]> {
  const { module, worker } = await loadPdfJs();
  const task = module.getDocument({ data: decodeBase64(pdf), worker });
  const document = await task.promise;
  try {
    const pages: DrawnPage[] = [];
    for (let number = 1; number <= document.numPages; number++) {
      const page = await document.getPage(number);
      const viewport = page.getViewport({ scale: scale() });
      const canvas = window.document.createElement("canvas");
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      await page.render({ canvas, viewport }).promise;
      const height = page.getViewport({ scale: 1 }).height;
      const text = await page.getTextContent();
      const lines: TextLine[] = [];
      for (const item of text.items) {
        if (!("str" in item) || !item.str.trim()) continue;
        const size = item.height || Math.abs(item.transform[3] ?? 0);
        const baseline = height - (item.transform[5] ?? 0);
        lines.push({ top: baseline - size * 0.8, bottom: baseline + size * 0.25 });
      }
      pages.push({ canvas, lines });
    }
    return pages;
  } finally {
    await task.destroy();
  }
}

export type ResumePreviewProps = {
  /** What the server printed. Undefined while the first print is on its way; null for nothing. */
  preview: PrintedPreview | null | undefined;
  /** What the pages are of, for screen readers: "Your profile as it prints". */
  label: string;
  /** The section to scroll to, and the entry to tint. */
  target: PreviewTarget;
  /** Beside "Preview" in the bar over the pages, such as "2 pages". */
  status?: string;
  /** More of the bar, after the status: Tailor's fit controls. */
  bar?: JSX.Element;
  /** Shown on the empty page when there's nothing to print. */
  emptyText?: string;
  /**
   * Drawn over each page, after its marks: Tailor's cut line. Gets the page number and the print
   * the pages were drawn from, which says where the margins are.
   */
  pageOverlay?: (page: number, printed: PrintedPreview) => JSX.Element;
};

/** The live preview in the section editor's right pane. */
export function ResumePreview(props: ResumePreviewProps) {
  const [pages, setPages] = createSignal<DrawnPage[]>([]);
  const [failed, setFailed] = createSignal(false);
  const [zoom, setZoom] = createSignal<Zoom>("close");
  const [box, setBox] = createSignal({ width: 0, height: 0 });
  // What the drawn pages are of: the blocks of the print they came from.
  const [drawn, setDrawn] = createSignal<PrintedPreview | null>(null);
  let scroller: HTMLDivElement | undefined;

  const pageSize = () => drawn()?.pageSize ?? [595.28, 841.89];
  /** The share of the page's width the text runs across, between the side margins. */
  const textShare = () => {
    const [w] = pageSize();
    const [left, , right] = drawn()?.margins ?? [0, 0, 0, 0];
    return { left: left / w, text: (w - left - right) / w };
  };
  // Whole page fits the page in the pane. Close up crops the side margins so the text runs the
  // pane's full width, and scrolls to the section being edited: on a narrow pane that is about
  // half as large again, on a wide one it stops at twice the page's real size.
  // The scroll area's content box, inside its padding: where Close up runs the text.
  const textRoom = () => Math.max(160, box().width);
  const width = createMemo(() => {
    const [w, h] = pageSize();
    if (zoom() === "close") return Math.min(textRoom() / textShare().text, REAL_WIDTH * 2);
    const room = Math.max(160, box().width - GUTTER * 2);
    return Math.min(room, REAL_WIDTH, Math.max(120, (box().height - GUTTER * 2 - 20) * (w / h)));
  });
  /** How far Close up moves the page left, so its left margin sits off the pane. */
  const shift = () => {
    if (zoom() !== "close") return 0;
    const text = width() * textShare().text;
    // Centred when the text is narrower than the pane, at the twice-real-size cap.
    return width() * textShare().left - Math.max(0, (textRoom() - text) / 2);
  };

  const regions = createMemo((): Region[] => {
    const printed = drawn();
    if (!printed || !props.target.item) return [];
    return regionsFor(
      printed.blocks,
      pages().map((page) => page.lines),
      props.target
    );
  });

  // Close up fades everything but the section being edited: these are the stretches to fade,
  // per page, in points.
  const veils = createMemo((): Region[] => {
    const printed = drawn();
    if (zoom() !== "close" || !printed) return [];
    const [, height] = printed.pageSize;
    const shown = regionsFor(
      printed.blocks,
      pages().map((page) => page.lines),
      { section: props.target.section }
    );
    const faded: Region[] = [];
    pages().forEach((_, index) => {
      const page = index + 1;
      let top = 0;
      for (const region of shown.filter((r) => r.page === page).sort((a, b) => a.top - b.top)) {
        if (region.top - 6 > top) faded.push({ page, top, bottom: region.top - 6 });
        top = Math.max(top, region.bottom + 6);
      }
      if (top < height) faded.push({ page, top, bottom: height });
    });
    return faded;
  });

  /** The first place the target starts, or null when it isn't on the page. */
  const targetTop = (): { page: number; top: number } | null => {
    const printed = drawn();
    if (!printed) return null;
    if (props.target.section === "basics") return { page: 1, top: 0 };
    const block = printed.blocks.find(
      (b) =>
        b.section === props.target.section && (!props.target.item || b.item === props.target.item)
    );
    return block ? { page: block.page, top: block.top } : null;
  };

  const scrollToTarget = (onlyIfHidden: boolean) => {
    const at = targetTop();
    if (!scroller || !at) return;
    const frame = scroller.querySelectorAll<HTMLElement>(".preview__page")[at.page - 1];
    if (!frame) return;
    const [, pageHeight] = pageSize();
    const y =
      zoom() === "whole"
        ? frame.offsetTop - GUTTER
        : frame.offsetTop + (at.top / pageHeight) * frame.offsetHeight - 40;
    if (onlyIfHidden) {
      const visible =
        y >= scroller.scrollTop && y + 40 <= scroller.scrollTop + scroller.clientHeight;
      if (visible) return;
    }
    scroller.scrollTo({
      top: Math.max(0, y),
      behavior: onlyIfHidden || prefersReducedMotion() ? "auto" : "smooth",
    });
  };

  // Effects are made on the server too, though they only run in the browser: each one takes a
  // hydration id, so making them in the browser alone would shift every id after them.
  let run = 0;
  createEffect(
    () => props.preview,
    (preview) => {
      if (!preview) {
        if (preview === null) {
          run++;
          setPages([]);
          setDrawn(null);
        }
        return;
      }
      const current = ++run;
      const first = untrack(pages).length === 0;
      draw(preview.pdf).then(
        (next) => {
          if (current !== run) return;
          setFailed(false);
          setPages(next);
          setDrawn(preview);
          requestAnimationFrame(() => scrollToTarget(!first));
        },
        () => {
          if (current === run) setFailed(true);
        }
      );
    }
  );

  // A new section or entry, a new zoom, or a section picked again: bring it into view.
  const picked = useSectionPicks();
  const shows = createMemo(
    () => `${props.target.section}/${props.target.item ?? ""}/${zoom()}/${picked?.()}`
  );
  createEffect(shows, () => {
    requestAnimationFrame(() => scrollToTarget(false));
  });

  // Follows the scroll area's size, for the zoom.
  const observer =
    typeof ResizeObserver === "undefined"
      ? null
      : new ResizeObserver(([entry]) => {
          if (!entry) return;
          const { width: w, height: h } = entry.contentRect;
          setBox((last) =>
            Math.abs(last.width - w) < 1 && Math.abs(last.height - h) < 1
              ? last
              : { width: w, height: h }
          );
        });
  onCleanup(() => observer?.disconnect());
  const observe = (element: HTMLDivElement) => {
    scroller = element;
    observer?.observe(element);
  };

  const percent = (value: number, of: number) => `${(value / of) * 100}%`;

  return (
    <div class="preview">
      <div class="preview__bar">
        <span class="preview__title">Preview</span>
        <span class="preview__status">{props.status}</span>
        {props.bar}
        <span class="preview__grow" />
        <Button
          variant="quiet"
          size="small"
          icon
          class="preview__zoom"
          aria-label="Whole page"
          title="Whole page"
          aria-pressed={zoom() === "whole" ? "true" : "false"}
          onClick={() => setZoom(zoom() === "whole" ? "close" : "whole")}
        >
          <Icon name="page" />
        </Button>
        <PreviewClose />
      </div>
      <div
        ref={observe}
        class={["preview__scroll", { "preview__scroll--close": zoom() === "close" }]}
        role="group"
        aria-label={props.label}
        aria-busy={props.preview === undefined ? "true" : "false"}
      >
        <div
          class="preview__pages"
          style={{ "--page-width": `${width()}px`, "--page-shift": `${shift()}px` }}
        >
          <Show
            when={pages().length > 0 && !failed()}
            fallback={
              <Show
                when={failed() || props.preview === null}
                fallback={
                  <div class="preview__page preview__page--empty preview__page--drawing">
                    <DrawingPage />
                  </div>
                }
              >
                <div class="preview__page preview__page--empty">
                  <p>
                    {failed()
                      ? "The preview couldn’t be drawn."
                      : (props.emptyText ?? "Nothing to show yet.")}
                  </p>
                </div>
              </Show>
            }
          >
            <For each={pages()}>
              {(page, index) => (
                <div
                  class="preview__page"
                  role="img"
                  aria-label={`Page ${index() + 1} of ${pages().length}`}
                >
                  {page.canvas}
                  <For each={veils().filter((veil) => veil.page === index() + 1)}>
                    {(veil) => (
                      <div
                        class="preview__veil"
                        aria-hidden="true"
                        style={{
                          top: percent(veil.top, pageSize()[1]),
                          height: percent(veil.bottom - veil.top, pageSize()[1]),
                        }}
                      />
                    )}
                  </For>
                  <For each={regions().filter((region) => region.page === index() + 1)}>
                    {(region) => {
                      const [w, h] = pageSize();
                      const [left, , right] = drawn()?.margins ?? [40, 40, 40, 40];
                      return (
                        <div
                          class="preview__mark"
                          aria-hidden="true"
                          style={{
                            left: percent(left - 8, w),
                            width: percent(w - left - right + 14, w),
                            top: percent(region.top - 3, h),
                            height: percent(region.bottom - region.top + 6, h),
                          }}
                        />
                      );
                    }}
                  </For>
                  <Show when={props.pageOverlay && drawn()}>
                    {(printed) => props.pageOverlay?.(index() + 1, printed())}
                  </Show>
                  <span class="preview__number" aria-hidden="true">
                    {index() + 1} / {pages().length}
                  </span>
                </div>
              )}
            </For>
          </Show>
        </div>
      </div>
    </div>
  );
}
