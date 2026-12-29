import { useLocation, useNavigate } from "@solidjs/router";
import type { JSX } from "@solidjs/web";
import {
  children,
  createContext,
  createEffect,
  createSignal,
  onCleanup,
  onSettled,
  Show,
  untrack,
  useContext,
} from "solid-js";

import { trapTab } from "../../lib/focus";
import { Button } from "../Button";
import { Dialog } from "../Dialog";
import { Icon } from "../Icon";
import { Menu, type MenuEntry } from "../Menu";
import { SideNav, type SideNavItem } from "../SideNav";

// The section editor's shell, shared by Profile and Tailor: sections on the left, the chosen
// section in the middle, the live preview on the right. What goes in each pane is the caller's;
// the shell owns the layout, the section list and how the preview opens on smaller screens.
// See the editor overview in apps/app/guide.md.

/** A row of the section list. Its key is `basics`, `summary`, a section key, or a mode's own. */
export type EditorSection = Omit<SideNavItem, "href">;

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
  /** Moves a section to place `to` among those that move. It has to show at once. */
  onMove: (key: string, to: number) => void;
  /** The sections not in the list yet, offered under "Add section". */
  add?: readonly { key: string; label: string }[];
  /** Called once the section chosen there is selected. */
  onAdd?: (key: string) => void;
  /** The middle pane: the current section's editor. */
  children: JSX.Element;
  /** The right pane: usually a ResumePane. */
  preview: JSX.Element;
  /** The button that opens the preview on smaller screens: "Preview · 2 pages". */
  previewButton: string;
  /** Something waits in the preview, so its button is the page's main one. */
  previewWaits?: boolean;
  /** The person opened the preview with its button, and it is all in view. */
  onPreview?: () => void;
};

type Shell = {
  closePreview: () => void;
  /** Counts the picks in the section list, so picking the open section counts too. */
  picked: () => number;
  /** Closes the preview if it lies over the form, then goes on: focus is the caller's to place. */
  toForm: (then: () => void) => void;
  /** Whether there is an order to change: two sections that move. */
  canReorder: () => boolean;
  /** Opens the list in a dialog, to be put in order. */
  reorder: () => void;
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

/** From here up, the preview is beside the editor. */
const WIDE = "(min-width: 64rem)";
/** Where the sections are a strip of chips, which can't be dragged. */
const PHONE = "(max-width: 45rem)";

/**
 * The ⋯ of the side pane's bar. On a phone it also has "Reorder sections". Nothing shows while it
 * has nothing to offer.
 */
export function SectionMenu(props: { items?: readonly MenuEntry[] }) {
  const shell = useContext(ShellContext);
  const [phone, setPhone] = createSignal(false);
  onSettled(() => {
    const query = window.matchMedia(PHONE);
    const onChange = () => setPhone(query.matches);
    onChange();
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  });
  const entries = (): MenuEntry[] => [
    ...(props.items ?? []),
    ...(phone() && shell?.canReorder()
      ? [{ label: "Reorder sections", onSelect: () => shell.reorder() }]
      : []),
  ];
  return (
    <Show when={entries().length > 0}>
      <Menu
        align="end"
        triggerLabel="More"
        triggerClass="button button--quiet button--icon"
        trigger={<Icon name="more" />}
        items={entries()}
      />
    </Show>
  );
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
  const [reordering, setReordering] = createSignal(false);
  // The dialog's list is drawn when it is first opened, and stays while the dialog leaves.
  const [reordered, setReordered] = createSignal(false);
  const location = useLocation();
  const navigate = useNavigate();
  // Resolved once: reading a JSX prop twice builds it twice and upsets hydration.
  const foot = children(() => props.foot);
  let fab: HTMLButtonElement | undefined;
  let pane: HTMLElement | undefined;
  let main: HTMLElement | undefined;

  // The open preview is an entry in history, so Back closes it.
  let asked = false;
  const openPreview = () => {
    asked = true;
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
        const byButton = asked;
        asked = false;
        requestAnimationFrame(async () => {
          pane?.querySelector<HTMLElement>(".section-editor__close")?.focus();
          if (!byButton) return;
          await Promise.allSettled(pane?.getAnimations().map(({ finished }) => finished) ?? []);
          if (untrack(open)) props.onPreview?.();
        });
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

  if (typeof window !== "undefined") {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !open() || event.defaultPrevented) return;
      // Escape is theirs first.
      if (document.querySelector("dialog[open], :popover-open")) return;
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

  const items = () =>
    props.sections.map((section) => ({ ...section, href: `?sec=${section.key}` }));
  const canReorder = () => props.sections.filter((section) => !section.fixed).length > 1;
  const reorder = () => {
    setReordered(true);
    setReordering(true);
  };

  return (
    <ShellContext value={{ closePreview, picked, toForm, canReorder, reorder }}>
      <div
        class={["section-editor frame frame--resume", props.class]}
        data-preview-open={open() ? "" : undefined}
      >
        <aside class="section-editor__side pane pane--side" inert={open()}>
          {props.head}
          <SideNav
            label={props.label}
            class="section-editor__nav"
            items={items()}
            current={props.current}
            onSelect={pick}
            onMove={props.onMove}
            add={props.add}
            onAdd={(key) => {
              pick(key);
              props.onAdd?.(key);
            }}
          />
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
          class={["section-editor__fab press", { "section-editor__fab--main": props.previewWaits }]}
          aria-expanded={open() ? "true" : "false"}
          onClick={openPreview}
        >
          <Icon name="eye" />
          <span>{props.previewButton}</span>
        </button>
      </div>
      <Dialog
        open={reordering()}
        onClose={() => setReordering(false)}
        title="Reorder sections"
        size="small"
        dismissable
      >
        <Show when={reordered()}>
          <SideNav
            label="Sections in order"
            class="sidenav--dialog"
            items={items()}
            onMove={props.onMove}
          />
        </Show>
      </Dialog>
    </ShellContext>
  );
}
