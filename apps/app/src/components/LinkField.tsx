import type { JSX } from "@solidjs/web";
import { createMemo, createSignal, omit, Show } from "solid-js";

import { linkProblem, siteFromUrl, withHttps } from "../lib/link-site";
import { FieldError, FieldHead, fieldIds } from "./Field";
import { Icon } from "./Icon";

type LinkFieldProps = Omit<
  JSX.InputHTMLAttributes<HTMLInputElement>,
  "value" | "onInput" | "onChange" | "onBlur"
> & {
  label: string;
  value: string;
  onInput: (value: string) => void;
  /** What else is wrong. The field checks by itself that it holds an address, once it is left. */
  error?: string;
  optional?: boolean;
  /** The label is for screen readers only. */
  labelHidden?: boolean;
};

/**
 * An address field that names the site as you type: "github.com/ada" shows GitHub, an address we
 * don't know shows Website. The name is read out with the field.
 */
export function LinkField(props: LinkFieldProps) {
  const rest = omit(
    props,
    "label",
    "value",
    "onInput",
    "error",
    "optional",
    "id",
    "class",
    "labelHidden"
  );
  const ids = fieldIds(props);
  const siteId = `${ids.id}-site`;
  // From the value the caller holds, so undo, reload and import move the name with the text.
  const site = createMemo(() => siteFromUrl(props.value));
  // Set by leaving the field, and until the value is right: nothing turns red mid-word.
  const [left, setLeft] = createSignal(false);
  const error = () => props.error || (left() ? linkProblem(props.value) : undefined);
  let input: HTMLInputElement | undefined;

  return (
    <div class={props.class ? `field ${props.class}` : "field"}>
      <FieldHead
        for={ids.id}
        label={props.label}
        optional={props.optional}
        hidden={props.labelHidden}
      />
      <div
        class="link-input"
        data-invalid={error() ? "" : undefined}
        // The site name is part of the field's box: pressing it puts the caret in the input.
        onPointerDown={(event) => {
          if (event.target === input) return;
          event.preventDefault();
          input?.focus();
        }}
      >
        <Show when={site()}>
          {(found) => (
            <span class="link-input__site" id={siteId} data-known={found().known ? "" : undefined}>
              <Icon name={found().known ? "link" : "globe"} />
              {found().label}
            </span>
          )}
        </Show>
        <input
          {...rest}
          ref={(element) => {
            input = element;
          }}
          id={ids.id}
          class="link-input__input"
          type="url"
          inputmode="url"
          autocomplete="url"
          spellcheck={false}
          value={props.value}
          aria-describedby={
            [site() && siteId, error() && ids.errorId].filter(Boolean).join(" ") || undefined
          }
          aria-invalid={error() ? "true" : undefined}
          onInput={(event) => {
            const { value } = event.currentTarget;
            if (!linkProblem(value)) setLeft(false);
            props.onInput(value);
          }}
          // Once it has been typed: on leaving the field, or with Enter.
          onChange={(event) => {
            const { value } = event.currentTarget;
            const full = withHttps(value);
            if (full !== value) props.onInput(full);
          }}
          onBlur={() => setLeft(true)}
        />
      </div>
      <FieldError id={ids.errorId} error={error()} />
    </div>
  );
}
