import type { JSX } from "@solidjs/web";
import { createSignal, For, onCleanup, Show, untrack } from "solid-js";

import { focusIsAdrift, trapTab } from "../lib/focus";
import { formatMonth, isPresent, MONTHS, type MonthValue, parseMonth } from "../lib/months";
import { FieldError, FieldHead, fieldIds } from "./Field";
import { Icon } from "./Icon";

type MonthPickerProps = {
  label: string;
  /** A stored date: "Mar 2021", "2021", or empty. */
  value: string | undefined;
  onChange: (value: string) => void;
  id?: string;
  disabled?: boolean;
  /** Shown in place of the value when there is none, or when the field is disabled. */
  placeholder?: string;
  error?: string;
  /** Something at the right end of the label row, such as the "Current" switch. */
  aside?: JSX.Element;
  class?: string;
};

const GAP = 4;
const LONG = new Intl.DateTimeFormat("en", { month: "long" });
const monthName = (month: number) => LONG.format(new Date(2000, month, 1));

/**
 * A month and year, picked from a small calendar of months: a year with arrows either side, and
 * the twelve months under it. It writes "Mar 2021", the way the profile keeps dates. Arrow keys
 * move through the months, Page Up and Page Down change the year, Tab stays inside it, and Escape
 * closes it (and only it, inside a dialog). Focus goes back to the button however it closes.
 */
export function MonthPicker(props: MonthPickerProps) {
  const ids = fieldIds(props);
  const panelId = `${ids.id}-panel`;
  const [open, setOpen] = createSignal(false);
  const [year, setYear] = createSignal(new Date().getFullYear());
  let button: HTMLButtonElement | undefined;
  let panel: HTMLDivElement | undefined;

  const picked = () => parseMonth(props.value);
  const shown = () => {
    if (props.disabled) return props.placeholder ?? "";
    const value = picked();
    return value ? formatMonth(value) : (props.value?.trim() ?? "");
  };

  const place = () => {
    if (!button || !panel) return;
    const box = button.getBoundingClientRect();
    panel.style.left = `${Math.min(box.left, window.innerWidth - panel.offsetWidth - 8)}px`;
    const height = panel.offsetHeight;
    const below = box.bottom + GAP + height <= window.innerHeight || box.top - GAP - height < 0;
    panel.style.top = `${below ? box.bottom + GAP : box.top - GAP - height}px`;
  };

  const focusMonth = (month: number) =>
    requestAnimationFrame(() =>
      panel?.querySelector<HTMLButtonElement>(`[data-month="${month}"]`)?.focus()
    );

  const show = () => {
    if (open() || props.disabled) return;
    const value = picked();
    setYear(value?.year ?? new Date().getFullYear());
    setOpen(true);
    panel?.showPopover();
    place();
    focusMonth(value?.month ?? new Date().getMonth());
  };

  const hide = (refocus = true) => {
    if (!untrack(open)) return;
    setOpen(false);
    if (panel?.matches(":popover-open")) panel.hidePopover();
    if (refocus) button?.focus();
  };

  const choose = (value: MonthValue | null) => {
    props.onChange(value ? formatMonth(value) : "");
    hide();
  };

  const onReposition = () => {
    if (untrack(open)) place();
  };
  if (typeof window !== "undefined") {
    window.addEventListener("resize", onReposition);
    window.addEventListener("scroll", onReposition, true);
    onCleanup(() => {
      window.removeEventListener("resize", onReposition);
      window.removeEventListener("scroll", onReposition, true);
    });
  }
  // Leaving the page closes the panel. Its state goes with the component, and Solid 2.0.5 refuses
  // signal writes during cleanup.
  onCleanup(() => {
    if (panel?.matches(":popover-open")) panel.hidePopover();
  });

  const onGridKey = (event: KeyboardEvent) => {
    const target = event.target as HTMLElement;
    const month = Number(target.dataset.month);
    if (Number.isNaN(month)) return;
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -3, ArrowDown: 3 }[event.key];
    if (step !== undefined) {
      event.preventDefault();
      const next = month + step;
      if (next < 0 || next > 11) {
        setYear(year() + (next < 0 ? -1 : 1));
        focusMonth((next + 12) % 12);
      } else focusMonth(next);
    } else if (event.key === "PageUp" || event.key === "PageDown") {
      event.preventDefault();
      setYear(year() + (event.key === "PageUp" ? -1 : 1));
      focusMonth(month);
    }
  };

  return (
    <div class={props.class ? `field ${props.class}` : "field"}>
      <FieldHead for={ids.id} label={props.label} aside={props.aside} />
      <button
        ref={(element) => {
          button = element;
        }}
        id={ids.id}
        type="button"
        class="input month-picker"
        disabled={props.disabled}
        aria-haspopup="dialog"
        aria-expanded={open() ? "true" : "false"}
        aria-controls={panelId}
        aria-describedby={ids.describedBy()}
        aria-invalid={props.error ? "true" : undefined}
        data-empty={shown() ? undefined : ""}
        onClick={() => (open() ? hide() : show())}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" && !open()) {
            event.preventDefault();
            show();
          }
        }}
      >
        <span class="month-picker__value">{shown() || "Month and year"}</span>
        <Icon name="calendar" class="month-picker__icon" />
      </button>
      <div
        ref={(element) => {
          panel = element;
        }}
        id={panelId}
        class="month-panel"
        role="dialog"
        aria-label={`${props.label}: pick a month`}
        popover="auto"
        onToggle={(event) => {
          if ((event as ToggleEvent).newState !== "closed" || !open()) return;
          // Light dismiss: focus goes back to the button, unless a click put it somewhere else.
          setOpen(false);
          if (focusIsAdrift(panel)) button?.focus();
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            // Handled here: a dialog around it stays open.
            event.preventDefault();
            event.stopPropagation();
            hide();
          } else if (panel) trapTab(event, panel);
        }}
      >
        <div class="month-panel__head">
          <button
            type="button"
            class="month-panel__step"
            aria-label="Previous year"
            onClick={() => setYear(year() - 1)}
          >
            <Icon name="chevron-left" />
          </button>
          <span class="month-panel__year" aria-live="polite">
            {year()}
          </span>
          <button
            type="button"
            class="month-panel__step"
            aria-label="Next year"
            onClick={() => setYear(year() + 1)}
          >
            <Icon name="chevron-right" />
          </button>
        </div>
        <div class="month-panel__grid" onKeyDown={onGridKey}>
          <For each={[...MONTHS.keys()]}>
            {(month) => {
              const selected = () => picked()?.year === year() && picked()?.month === month;
              return (
                <button
                  type="button"
                  class="month-panel__month"
                  data-month={month}
                  aria-pressed={selected() ? "true" : "false"}
                  aria-label={`${monthName(month)} ${year()}`}
                  onClick={() => choose({ year: year(), month })}
                >
                  {MONTHS[month]}
                </button>
              );
            }}
          </For>
        </div>
        <Show when={props.value && !isPresent(props.value)}>
          <div class="month-panel__foot">
            <button type="button" class="month-panel__clear" onClick={() => choose(null)}>
              Clear
            </button>
          </div>
        </Show>
      </div>
      <FieldError id={ids.errorId} error={props.error} />
    </div>
  );
}
