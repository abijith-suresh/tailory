import { onCleanup } from "solid-js";

import { focusIsAdrift } from "../../lib/focus";

/** What a mark, or the bar's button, carries in `data-mark`: the keys of the changes it opens. */
export const markKeys = (items: readonly { key: string }[]) =>
  items.map((item) => item.key).join("\n");

/**
 * Puts focus back on a mark once its popover closes: the mark it opened from, else (when Keep or
 * Undo took that mark away) the next mark on the page, else the one before. The marks are drawn
 * again whenever the view reloads, so it goes by key, and `restore` runs again after each redraw.
 * With no mark left it goes to `home`, so that Tab goes on from there and not from the top. It only
 * takes focus that nothing else holds, and lets go once the person clicks somewhere.
 */
export function createMarkFocus(home: () => HTMLElement | null) {
  /** The marks to try, best first. Null while nobody is reviewing. */
  let tries: string[] | null = null;
  const marks = () =>
    [...document.querySelectorAll<HTMLElement>("button[data-mark]")].map((mark) => ({
      mark,
      keys: mark.dataset.mark?.split("\n") ?? [],
    }));

  /** The mark that opens a change, as the page draws it now. */
  const find = (key: string) => marks().find(({ keys }) => keys.includes(key))?.mark;

  if (typeof window !== "undefined") {
    const letGo = () => {
      tries = null;
    };
    document.addEventListener("pointerdown", letGo, true);
    onCleanup(() => document.removeEventListener("pointerdown", letGo, true));
  }

  return {
    /** The mark, or the bar's button, that opens one of these changes, as the page draws it now. */
    markOf: (items: readonly { key: string }[]) =>
      items.map(({ key }) => find(key)).find((mark) => mark !== undefined),
    /** A popover opened from this mark. */
    from(anchor: HTMLElement) {
      const order = marks();
      const at = order.findIndex(({ mark }) => mark === anchor);
      tries = [
        ...order.slice(Math.max(at, 0)),
        ...order.slice(0, Math.max(at, 0)).reverse(),
      ].flatMap(({ keys }) => keys);
    },
    /** An answer to everything at once, from the bar, which may go. */
    fromBar() {
      tries = [];
    },
    /** Focuses the mark, or its nearest neighbour, if focus is adrift (or still in `within`). */
    restore(within?: Element | null) {
      if (!tries || !focusIsAdrift(within)) return;
      for (const key of tries) {
        const mark = find(key);
        if (mark) {
          mark.focus();
          return;
        }
      }
      home()?.focus({ preventScroll: true });
    },
  };
}
