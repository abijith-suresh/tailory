// Focus helpers for the pages, dialogs, popovers and the preview drawer.

import { splitList } from "@tailory/core";
import { flush } from "solid-js";

import { sameJson, type Tree, valueAt } from "./edits";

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
 * What Tab reaches inside `root`, in order, leaving out anything hidden, inert or in a closed
 * popover, and the radios of a group other than its checked one, as the browser does.
 */
export const focusables = (root: HTMLElement) =>
  [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (element) =>
      !element.closest("[hidden], [inert]") &&
      element.closest<HTMLElement>("[popover]")?.matches(":popover-open") !== false &&
      !skippedRadio(element)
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

/** The text field the person is in. None while they are in another window, wherever the caret is. */
export const textField = () => {
  const field = document.activeElement;
  return document.hasFocus() &&
    field?.matches("textarea, input:not([type=checkbox], [type=radio], [type=file])")
    ? (field as HTMLInputElement | HTMLTextAreaElement)
    : null;
};

/** What scrolls `element`: the pane it is in, or the page. */
export const scrollerOf = (element: Element) => {
  let at = element.parentElement;
  while (at && !/auto|scroll/.test(getComputedStyle(at).overflowY)) at = at.parentElement;
  return at ?? document.documentElement;
};

/**
 * Makes a change to the page that leaves what the person looks at where it is on the screen: the
 * field they are in, or the control if it is marked with `data-hold-place` around it, and in every
 * other pane what the page marks with `data-still`, whatever comes in above it. What such a control
 * brings in at the top of the page pushes the rest down, where it would cover it. Focus stays too.
 */
export const inPlace = (change: () => void) => {
  const at = document.activeElement;
  const stills = [...document.querySelectorAll("[data-still]")];
  const own = at?.closest("[data-hold-place]");
  const holds =
    stills.length === 0 || own || textField() || stills.some((still) => still.contains(at));
  const held = own ? stills.filter((still) => scrollerOf(still).scrollTop > 0) : stills;
  const watched = [holds ? at : null, ...held].flatMap((element) =>
    element ? [{ element, top: element.getBoundingClientRect().top }] : []
  );
  change();
  flush();
  // Without `moveBefore`, a row that changes places is taken out to be put in, and loses focus.
  if (at instanceof HTMLElement && at.isConnected && focusIsAdrift()) {
    at.focus({ preventScroll: true });
  }
  const kept = new Set<Element>();
  for (const { element, top } of watched) {
    if (!element.isConnected) continue;
    const scroller = scrollerOf(element);
    if (kept.has(scroller)) continue;
    kept.add(scroller);
    const moved = element.getBoundingClientRect().top - top;
    if (moved) scroller.scrollTop += moved;
  }
};

/**
 * `data` with the text of the field the person is in as the field has it: `data` itself when that
 * is what it says, and undefined when what the field is for is gone. The field says where its text
 * is with `data-path`: keys, and the ids of items in lists, with slashes between. `data-list` marks
 * one that holds a list, with commas between.
 */
export const keepField = <T>(data: T): T | undefined => {
  const field = textField();
  const path = field?.dataset.path?.split("/");
  const key = path?.pop();
  // Without data, what the page is about is gone, and the page says so.
  if (!data || !field || !path || !key) return data;
  const kept = structuredClone(data);
  const holder = valueAt(kept, path) as Tree | null | undefined;
  if (!holder) return undefined;
  const isList = field.dataset.list !== undefined;
  const own = isList ? splitList(field.value) : field.value;
  if (sameJson(holder[key] ?? (isList ? [] : ""), own)) return data;
  holder[key] = own;
  return kept;
};

/** The second click of a double click or tap: what is under it may not be what it was meant for. */
export const isSecondClick = (event: MouseEvent) => event.detail > 1;
