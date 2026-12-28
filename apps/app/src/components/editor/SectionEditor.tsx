import { useLocation, useNavigate } from "@solidjs/router";
import type { JSX } from "@solidjs/web";
import {
  children,
  createContext,
  createEffect,
  createSignal,
  For,
  onCleanup,
  onSettled,
  Show,
  useContext,
} from "solid-js";

import { trapTab } from "../../lib/focus";
import { flip } from "../../lib/motion";
import { Button } from "../Button";
import { Icon } from "../Icon";

// The section editor's shell, shared by Profile and Tailor: sections on the left, the chosen
// section in the middle, the live preview on the right. What goes in each pane is the caller's;
// the shell owns the layout, the section list and how the preview opens on smaller screens.
// See the editor overview in apps/app/guide.md.

export type EditorSection = {
  /** `basics`, `summary`, a section key, or anything the mode adds, such as `job`. */
  key: string;
  label: string;
  /** Beside the label: entries in the section ("4"), or kept of total in Tailor ("3/4"). */
  count?: string | number;
  /** An agent changed it, and that waits for the person. */
  changed?: boolean;
};

export type SectionEditorProps = {
  /** Names the section list for screen readers: "Profile sections". */
  label: string;
  /** A class for the mode's own styles: "tailor". */
  class?: string;
  /** The left pane's bar: the page's name. */
  head: JSX.Element;
  /** Bottom of the left pane: Download PDF. On phones it sits in the bar. */
  foot?: JSX.Element;
  sections: readonly EditorSection[];
  /** The key of the section the middle pane shows. */
  current: string;
  onSelect: (key: string) => void;
  /** The middle pane: the current section's editor. */
  children: JSX.Element;
  /** The right pane: usually a ResumePane. */
  preview: JSX.Element;
  /** The button that opens the preview on smaller screens: "Preview · 2 pages". */
  previewButton: string;
};

type Shell = {
  closePreview: () => void;
  /** Counts the picks in the section list, so picking the open section counts too. */
  picked: () => number;
  /** Closes the preview if it lies over the form, then goes on: focus is the caller's to place. */
  toForm: (then: () => void) => void;
};

const ShellContext = createContext<Shell | undefined>(undefined);

export const useSectionEditor = () => useContext(ShellContext);

/** The button that closes the preview when it is a drawer or full screen. Put it in the bar. */
export function PreviewClose() {
  const shell = useContext(ShellContext);
  return (
    <Button
      variant="quiet"
      icon
      size="small"
      class="section-editor__close"
      aria-label="Close preview"
      onClick={() => shell?.closePreview()}
    >
      <Icon name="close" />
    </Button>
  );
}

const SECTION_LIST = "section-editor__sections";
/** From here up, the preview is beside the editor. */
const WIDE = "(min-width: 64rem)";

/**
 * Runs a change to the order of the sections through FLIP, so the sidebar's items slide to their
 * new places. Use it when moving a section.
 */
export function flipSections(change: () => unknown) {
  const list = document.querySelector<HTMLElement>(`.${SECTION_LIST}`);
  return list ? flip(list, change) : Promise.resolve(change()).then(() => []);
}

/**
 * Three panes: sections, the current section, and the preview. On wide screens the preview is a
 * region beside the editor. Under 64rem it is a drawer (full screen on phones), and while open it
 * is a modal dialog: the panes behind it and the app header are inert, Tab stays inside it, and
 * Escape or a click on the scrim closes it and puts focus back on the floating button.
 */
export function SectionEditor(props: SectionEditorProps) {
  const [open, setOpen] = createSignal(false);
  const [picked, setPicked] = createSignal(0);
  const location = useLocation();
  const navigate = useNavigate();
  // Resolved once: reading a JSX prop twice builds it twice and upsets hydration.
  const foot = children(() => props.foot);
  let fab: HTMLButtonElement | undefined;
  let pane: HTMLElement | undefined;
  let main: HTMLElement | undefined;

  // The open preview is an entry in history, so Back closes it.
  const openPreview = () => {
    navigate(location.pathname + location.search, { state: { preview: true }, scroll: false });
  };
  const closePreview = () => {
    if (open()) navigate(-1);
  };
  /** What to go on with once the preview is closed. */
  let onClosed: (() => void) | undefined;
  const toForm = (then: () => void) => {
    if (!open()) return then();
    onClosed = then;
    closePreview();
  };
  createEffect(
    () => Boolean((location.state as { preview?: boolean } | undefined)?.preview),
    (preview, was) => {
      // A reload keeps the entry. On a wide screen the preview is beside the editor anyway.
      setOpen(preview && !window.matchMedia(WIDE).matches);
      if (preview) {
        onClosed = undefined;
        requestAnimationFrame(() =>
          pane?.querySelector<HTMLElement>(".section-editor__close")?.focus()
        );
      } else if (was) {
        // The button is hidden while the preview is open; focus it once it shows again.
        const then = onClosed ?? (() => fab?.focus());
        onClosed = undefined;
        requestAnimationFrame(then);
      }
    }
  );

  const pick = (key: string) => {
    setPicked((times) => times + 1);
    props.onSelect(key);
    // The middle pane scrolls; on phones, the window does.
    requestAnimationFrame(() => {
      if (main) main.scrollTop = 0;
      window.scrollTo(0, 0);
    });
  };

  // On phones the sections are a row of chips: bring the current one into view.
  onSettled(() => {
    const nav = document.querySelector<HTMLElement>(".section-editor__nav");
    const current = nav?.querySelector<HTMLElement>('[aria-current="true"]');
    if (nav && current && nav.scrollWidth > nav.clientWidth) {
      nav.scrollLeft = current.offsetLeft - nav.clientWidth / 2 + current.offsetWidth / 2;
    }
  });

  if (typeof window !== "undefined") {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !open() || event.defaultPrevented) return;
      if (document.querySelector("dialog[open]")) return;
      event.preventDefault();
      closePreview();
    };
    // The drawer can't stay open when the window grows past it.
    const wide = window.matchMedia(WIDE);
    const onWide = () => {
      if (wide.matches) closePreview();
    };
    window.addEventListener("keydown", onKey);
    wide.addEventListener("change", onWide);
    onCleanup(() => {
      window.removeEventListener("keydown", onKey);
      wide.removeEventListener("change", onWide);
    });
  }

  // The app header is outside the shell; it goes inert with the panes behind the drawer. Made on
  // the server too, so hydration ids line up; only the body is skipped there.
  createEffect(open, (modal) => {
    if (typeof document === "undefined") return;
    const header = document.querySelector(".app-header");
    header?.toggleAttribute("inert", modal);
    return () => header?.removeAttribute("inert");
  });

  return (
    <ShellContext value={{ closePreview, picked, toForm }}>
      <div
        class={["section-editor frame frame--resume", props.class]}
        data-preview-open={open() ? "" : undefined}
      >
        <aside class="section-editor__side pane pane--side" inert={open()}>
          {props.head}
          <nav class="sidenav section-editor__nav" aria-label={props.label}>
            <ul class={`sidenav__list ${SECTION_LIST}`}>
              <For each={props.sections} keyed={(section) => section.key}>
                {(section) => (
                  <li data-flip-key={section().key}>
                    <a
                      class="sidenav__link"
                      href={`?sec=${section().key}`}
                      aria-current={section().key === props.current ? "true" : "false"}
                      onClick={(event) => {
                        event.preventDefault();
                        pick(section().key);
                        event.currentTarget.scrollIntoView?.({
                          block: "nearest",
                          inline: "nearest",
                        });
                      }}
                    >
                      <span>
                        {section().label}
                        <Show when={section().changed}>
                          <span class="sidenav__changed">
                            <span class="visually-hidden"> changes to review</span>
                          </span>
                        </Show>
                      </span>
                      <Show when={section().count !== undefined && section().count !== ""}>
                        <span class="sidenav__count">{section().count}</span>
                      </Show>
                    </a>
                  </li>
                )}
              </For>
            </ul>
          </nav>
          <Show when={foot.toArray().length > 0}>
            <div class="section-editor__foot">{foot()}</div>
          </Show>
        </aside>
        <section
          ref={(element) => {
            main = element;
          }}
          class="pane pane--main"
          aria-label="Section"
          inert={open()}
        >
          {props.children}
        </section>
        <div class="section-editor__scrim" aria-hidden="true" onClick={closePreview} />
        <section
          ref={(element) => {
            pane = element;
          }}
          class="section-editor__preview pane pane--desk"
          aria-label="Preview"
          role={open() ? "dialog" : undefined}
          aria-modal={open() ? "true" : undefined}
          onKeyDown={(event) => {
            if (open() && pane) trapTab(event, pane);
          }}
        >
          {props.preview}
        </section>
        <button
          ref={(element) => {
            fab = element;
          }}
          type="button"
          class="section-editor__fab press"
          aria-expanded={open() ? "true" : "false"}
          onClick={openPreview}
        >
          <Icon name="eye" />
          <span>{props.previewButton}</span>
        </button>
      </div>
    </ShellContext>
  );
}
