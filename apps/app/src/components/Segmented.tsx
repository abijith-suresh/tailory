import { createEffect, createUniqueId, For } from "solid-js";

import { glide } from "../lib/motion";

export type SegmentedOption<T extends string> = { value: T; label: string };

type SegmentedProps<T extends string> = {
  /** Names the group for screen readers: "Theme". */
  label: string;
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  name?: string;
  /** The labels are single figures, such as page counts. */
  numbers?: boolean;
  class?: string;
};

/**
 * A segmented control: two to four options side by side, one chosen. Radio buttons underneath,
 * so arrow keys move the choice and forms read it.
 */
export function Segmented<T extends string>(props: SegmentedProps<T>) {
  const name = props.name ?? createUniqueId();
  let group: HTMLDivElement | undefined;
  // The mark slides when the person chooses. A value that arrives some other way, such as the saved
  // theme once the page loads, only moves it.
  let shown: Element | null | undefined;
  const marked = () => group?.querySelector(":checked ~ .here");
  createEffect(
    () => props.value,
    () => {
      shown = marked();
    }
  );
  return (
    <div
      ref={(element) => {
        group = element;
      }}
      role="radiogroup"
      aria-label={props.label}
      class={["segmented", { "segmented--numbers": Boolean(props.numbers) }, props.class]}
    >
      <For each={props.options} keyed={(option) => option.value}>
        {(option) => (
          <label class="segmented__option">
            <input
              class="segmented__input"
              type="radio"
              name={name}
              value={option().value}
              checked={option().value === props.value}
              onChange={() => {
                const to = marked();
                glide(shown, to);
                shown = to;
                props.onChange(option().value);
              }}
            />
            <i class="here" />
            <span class="segmented__label">{option().label}</span>
          </label>
        )}
      </For>
    </div>
  );
}
