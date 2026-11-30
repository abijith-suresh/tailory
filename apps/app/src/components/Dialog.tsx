import type { JSX } from "@solidjs/web";
import { children, createEffect, createUniqueId, onCleanup, Show } from "solid-js";

import { focusables, trapTab } from "../lib/focus";
import { Button } from "./Button";
import { Icon } from "./Icon";

type DialogProps = {
  open: boolean;
  /** Called however it closes: Escape, the close button, a click outside (with `dismissable`). */
  onClose: () => void;
  title: string;
  children?: JSX.Element;
  /** Buttons along the bottom edge, primary last. */
  footer?: JSX.Element;
  /** Makes the body and footer one form, so Enter submits. */
  onSubmit?: (event: SubmitEvent & { currentTarget: HTMLFormElement }) => void;
  size?: "small";
  /** Close on a click outside. Leave off for dialogs that hold typing. */
  dismissable?: boolean;
  class?: string;
  /** Something is under way: Escape, the close button and a click outside leave it open. */
  busy?: boolean;
};

/**
 * A modal dialog on the native `<dialog>`: the rest of the page is inert while it's open, Tab
 * cycles inside it, Escape closes it, and focus goes back to whatever opened it. On phones it is
 * a sheet from the bottom edge. It enters and leaves with CSS (see "Motion" in the README).
 *
 * Focus starts on the element with `autofocus`, else the first field, else the close button.
 */
export function Dialog(props: DialogProps) {
  const titleId = createUniqueId();
  let dialog: HTMLDialogElement | undefined;
  let returnTo: HTMLElement | null = null;

  const restoreFocus = () => {
    const target = returnTo;
    returnTo = null;
    if (target?.isConnected) target.focus();
  };

  const show = () => {
    if (!dialog || dialog.open) return;
    returnTo = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialog.showModal();
    const body = dialog.querySelector<HTMLElement>(".dialog__body");
    const first =
      dialog.querySelector<HTMLElement>("[autofocus]") ??
      (body ? focusables(body)[0] : undefined) ??
      dialog.querySelector<HTMLElement>(".dialog__close");
    first?.focus();
  };

  createEffect(
    () => props.open,
    (open) => {
      if (open) show();
      else if (dialog?.open) dialog.close();
    }
  );

  onCleanup(() => {
    if (dialog?.open) dialog.close();
  });

  /** Closes it from the close button or a click outside, unless something is under way. */
  const dismiss = () => {
    if (!props.busy) dialog?.close();
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (!dialog) return;
    // The browser closes a modal dialog on Escape by itself; while busy, it stays open, or it
    // would shut with the open state still true.
    if (event.key === "Escape" && props.busy) event.preventDefault();
    trapTab(event, dialog);
  };

  const onClick = (event: MouseEvent) => {
    // A click on the backdrop lands on the dialog element itself, outside its box.
    if (!props.dismissable || !dialog || event.target !== dialog) return;
    const box = dialog.getBoundingClientRect();
    const inside =
      event.clientX >= box.left &&
      event.clientX <= box.right &&
      event.clientY >= box.top &&
      event.clientY <= box.bottom;
    if (!inside) dismiss();
  };

  // Resolved once: reading a JSX prop in `when` and again in the body would build it twice, and
  // the second copy misses its server-rendered element when the page hydrates.
  const footer = children(() => props.footer);

  const content = () => (
    <>
      <div class="dialog__body">{props.children}</div>
      <Show when={footer.toArray().length > 0}>
        <div class="dialog__foot">{footer()}</div>
      </Show>
    </>
  );

  return (
    <dialog
      ref={(element) => {
        dialog = element;
      }}
      class={["dialog", { "dialog--small": props.size === "small" }, props.class]}
      aria-labelledby={titleId}
      onKeyDown={onKeyDown}
      onClick={onClick}
      onCancel={(event) => {
        if (props.busy) event.preventDefault();
      }}
      onClose={() => {
        restoreFocus();
        if (props.open) props.onClose();
      }}
    >
      <div class="dialog__head">
        <h2 class="dialog__title" id={titleId}>
          {props.title}
        </h2>
        <Button
          variant="quiet"
          icon
          size="small"
          class="dialog__close"
          aria-label="Close"
          onClick={dismiss}
        >
          <Icon name="close" />
        </Button>
      </div>
      <Show when={props.onSubmit} fallback={content()}>
        {(onSubmit) => (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              onSubmit()(event);
            }}
          >
            {content()}
          </form>
        )}
      </Show>
    </dialog>
  );
}
