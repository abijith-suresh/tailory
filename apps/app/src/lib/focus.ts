// Focus helpers for the pages, dialogs, popovers and the preview drawer.

import { flush } from "solid-js";

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** A radio Tab skips: one in a group where another radio is the checked one. */
const skippedRadio = (element: HTMLElement) => {
  if (!(element instanceof HTMLInputElement) || element.type !== "radio" || element.checked) {
    return false;
  }
  const group = element.form ?? element.ownerDocument;
  return Boolean(
    element.name &&
      group.querySelector(`input[type="radio"][name="${CSS.escape(element.name)}"]:checked`)
  );
};

/**
 * What Tab reaches inside `root`, in order, leaving out anything hidden or inert, and the radios
 * of a group other than its checked one, as the browser does.
 */
export const focusables = (root: HTMLElement) =>
  [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (element) => !element.closest("[hidden], [inert]") && !skippedRadio(element)
  );

/** Keeps Tab inside `root`: past the last item it wraps to the first, and back again. */
export const trapTab = (event: KeyboardEvent, root: HTMLElement) => {
  if (event.key !== "Tab") return;
  const items = focusables(root);
  if (items.length === 0) return;
  const first = items[0];
  const last = items[items.length - 1];
  const at = document.activeElement;
  if (event.shiftKey && (at === first || !root.contains(at))) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && (at === last || !root.contains(at))) {
    event.preventDefault();
    first.focus();
  }
};

/**
 * True when nothing else has claimed focus: it fell to the body (its element went away or was
 * hidden), or it is still inside `within`. A closing popover takes focus back only then, so a click
 * on another field keeps that field.
 */
export const focusIsAdrift = (within?: Element | null) => {
  const at = document.activeElement;
  return !at || at === document.body || Boolean(within?.contains(at));
};

/** Makes a change to the page that leaves the element the person is in where it is on the screen. */
export const inPlace = (change: () => void) => {
  const element = document.activeElement;
  const top = element?.getBoundingClientRect().top ?? 0;
  change();
  flush();
  if (!element?.isConnected || element === document.body) return;
  let scroller = element.parentElement;
  while (scroller && !/auto|scroll/.test(getComputedStyle(scroller).overflowY)) {
    scroller = scroller.parentElement;
  }
  const moved = element.getBoundingClientRect().top - top;
  if (moved) (scroller ?? document.documentElement).scrollTop += moved;
};

/**
 * Whether `next` has the text of the field the person is in fewer times than `now`: someone changed
 * or removed it.
 */
export const takesTextAway = (now: unknown, next: unknown) => {
  const field = document.activeElement;
  if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)) return false;
  const text = JSON.stringify(field.value);
  const times = (data: unknown) => JSON.stringify(data).split(text).length;
  return times(next) < times(now);
};
