import type { JSX } from "@solidjs/web";
import { children, createUniqueId, omit, Show } from "solid-js";

type HeadProps = {
  /** The control's id, which the label points at. */
  for: string;
  label: string;
  /** Adds "(optional)" to the label. */
  optional?: boolean;
  /** Something at the right end of the label row, such as a "Current" switch. */
  aside?: JSX.Element;
  /** Only for screen readers, where what stands around the control says what it is. */
  hidden?: boolean;
};

/**
 * The one-line row over a control: its label, and anything beside it. Every field has it, so a
 * grid of fields lines up. For custom controls; they put a FieldError under the control.
 */
export function FieldHead(props: HeadProps) {
  // Resolved once: a JSX prop read in `when` and again in the body is built twice, and the second
  // copy misses its server-rendered element when the page hydrates.
  const aside = children(() => props.aside);
  return (
    <div class={props.hidden ? "visually-hidden" : "field__head"}>
      <label class="field__label" for={props.for}>
        {props.label}
        <Show when={props.optional}>
          <span class="field__optional"> (optional)</span>
        </Show>
      </label>
      <Show when={aside.toArray().length > 0}>
        <span class="field__aside">{aside()}</span>
      </Show>
    </div>
  );
}

type Common = {
  label: string;
  /**
   * Help under the control. Leave it out: fields say what they want in the label. A few older
   * screens still use it until their redesign.
   */
  hint?: string;
  /** What's wrong with the value. Only while it is wrong. */
  error?: string;
  optional?: boolean;
  aside?: JSX.Element;
};

/** Ids and aria wiring shared by every field. */
export function fieldIds(props: { id?: unknown; hint?: string; error?: string }) {
  const id = typeof props.id === "string" ? props.id : createUniqueId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy = () =>
    [props.hint && hintId, props.error && errorId].filter(Boolean).join(" ") || undefined;
  return { id, hintId, errorId, describedBy };
}

/** What's wrong, in full under the control. The control points at it with aria-describedby. */
export function FieldError(props: { id: string; error?: string }) {
  return (
    <Show when={props.error}>
      <p class="field__error" id={props.id}>
        {props.error}
      </p>
    </Show>
  );
}

function Hint(props: { id: string; hint?: string }) {
  return (
    <Show when={props.hint}>
      <p class="field__hint" id={props.id}>
        {props.hint}
      </p>
    </Show>
  );
}

type FieldProps = JSX.InputHTMLAttributes<HTMLInputElement> & Common;

/** A labelled text input. */
export function Field(props: FieldProps) {
  const rest = omit(props, "label", "hint", "error", "optional", "aside", "id", "class");
  const ids = fieldIds(props);
  return (
    <div class={props.class ? `field ${props.class}` : "field"}>
      <FieldHead for={ids.id} label={props.label} optional={props.optional} aside={props.aside} />
      <input
        {...rest}
        id={ids.id}
        class="input"
        aria-describedby={ids.describedBy()}
        aria-invalid={props.error ? "true" : undefined}
      />
      <FieldError id={ids.errorId} error={props.error} />
      <Hint id={ids.hintId} hint={props.hint} />
    </div>
  );
}

type TextAreaProps = JSX.TextareaHTMLAttributes<HTMLTextAreaElement> &
  Common & {
    /** The label is for screen readers only: the heading above already says it. */
    labelHidden?: boolean;
  };

/** A labelled multi-line input that grows with its text. */
export function TextArea(props: TextAreaProps) {
  const rest = omit(
    props,
    "label",
    "labelHidden",
    "hint",
    "error",
    "optional",
    "aside",
    "id",
    "class"
  );
  const ids = fieldIds(props);
  return (
    <div class={props.class ? `field ${props.class}` : "field"}>
      <FieldHead
        for={ids.id}
        label={props.label}
        optional={props.optional}
        aside={props.aside}
        hidden={props.labelHidden}
      />
      <textarea
        {...rest}
        id={ids.id}
        class="input textarea"
        aria-describedby={ids.describedBy()}
        aria-invalid={props.error ? "true" : undefined}
      />
      <FieldError id={ids.errorId} error={props.error} />
      <Hint id={ids.hintId} hint={props.hint} />
    </div>
  );
}
