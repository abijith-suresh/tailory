// Focus helpers shared by the dialogs, popovers and the preview drawer.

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
