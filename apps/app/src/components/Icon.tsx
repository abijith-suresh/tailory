import { Match, Switch } from "solid-js";

export type IconName =
  | "plus"
  | "close"
  | "check"
  | "copy"
  | "chevron-down"
  | "search"
  | "filter"
  | "more"
  | "link"
  | "globe"
  | "grip"
  | "arrow-up"
  | "arrow-down"
  | "scissors"
  | "download"
  | "external"
  | "page"
  | "calendar"
  | "chevron-left"
  | "chevron-right"
  | "upload"
  | "eye"
  | "gear";

/** A 16px line icon in the text colour. Decorative: label the control, not the icon. */
export function Icon(props: { name: IconName; class?: string }) {
  return (
    <svg
      class={props.class}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      stroke-width="1.5"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <Switch>
        <Match when={props.name === "plus"}>
          <path d="M8 3v10M3 8h10" />
        </Match>
        <Match when={props.name === "close"}>
          <path d="m4 4 8 8M12 4l-8 8" />
        </Match>
        <Match when={props.name === "check"}>
          <path d="m3.5 8.5 3 3 6-7" />
        </Match>
        <Match when={props.name === "copy"}>
          <rect x="5.5" y="5.5" width="8" height="8" rx="1.5" />
          <path d="M10.5 3.5v-.25c0-.4-.35-.75-.75-.75H3.25c-.4 0-.75.35-.75.75v6.5c0 .4.35.75.75.75h.25" />
        </Match>
        <Match when={props.name === "chevron-down"}>
          <path d="m4 6 4 4 4-4" />
        </Match>
        <Match when={props.name === "search"}>
          <circle cx="7" cy="7" r="4.25" />
          <path d="m10.25 10.25 3.25 3.25" />
        </Match>
        <Match when={props.name === "filter"}>
          <path d="M2.5 4.5h11M4.5 8h7M6.5 11.5h3" />
        </Match>
        <Match when={props.name === "more"}>
          <circle cx="3.5" cy="8" r="0.75" fill="currentColor" />
          <circle cx="8" cy="8" r="0.75" fill="currentColor" />
          <circle cx="12.5" cy="8" r="0.75" fill="currentColor" />
        </Match>
        <Match when={props.name === "link"}>
          <path d="M6.75 9.25a2.5 2.5 0 0 0 3.54 0l2.12-2.12a2.5 2.5 0 0 0-3.54-3.54l-.7.7" />
          <path d="M9.25 6.75a2.5 2.5 0 0 0-3.54 0L3.6 8.87a2.5 2.5 0 0 0 3.54 3.54l.7-.7" />
        </Match>
        <Match when={props.name === "globe"}>
          <circle cx="8" cy="8" r="5.5" />
          <path d="M2.5 8h11M8 2.5c1.6 1.6 2.25 3.5 2.25 5.5S9.6 11.9 8 13.5C6.4 11.9 5.75 10 5.75 8S6.4 4.1 8 2.5Z" />
        </Match>
        <Match when={props.name === "grip"}>
          <path d="M6 4h.01M10 4h.01M6 8h.01M10 8h.01M6 12h.01M10 12h.01" stroke-width="2.25" />
        </Match>
        <Match when={props.name === "arrow-up"}>
          <path d="M8 13V3M4 7l4-4 4 4" />
        </Match>
        <Match when={props.name === "arrow-down"}>
          <path d="M8 3v10M4 9l4 4 4-4" />
        </Match>
        <Match when={props.name === "scissors"}>
          <circle cx="4.5" cy="4.5" r="2" />
          <circle cx="4.5" cy="11.5" r="2" />
          <path d="M6.2 5.7 13.5 12M6.2 10.3 13.5 4" />
        </Match>
        <Match when={props.name === "download"}>
          <path d="M8 2.5v8M4.5 7 8 10.5 11.5 7M3 13.5h10" />
        </Match>
        <Match when={props.name === "external"}>
          <path d="M6.5 3.5h6v6M12.5 3.5l-8 8" />
        </Match>
        <Match when={props.name === "page"}>
          <path d="M4 2.5h5.5L12 5v8.5H4z" />
        </Match>
        <Match when={props.name === "calendar"}>
          <rect x="2.5" y="3.5" width="11" height="10" rx="1.5" />
          <path d="M2.5 6.5h11M5.5 2v3M10.5 2v3" />
        </Match>
        <Match when={props.name === "chevron-left"}>
          <path d="m10 4-4 4 4 4" />
        </Match>
        <Match when={props.name === "chevron-right"}>
          <path d="m6 4 4 4-4 4" />
        </Match>
        <Match when={props.name === "upload"}>
          <path d="M8 10.5v-8M4.5 6 8 2.5 11.5 6M3 13.5h10" />
        </Match>
        <Match when={props.name === "eye"}>
          <path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8 12.1 12.5 8 12.5 1.5 8 1.5 8Z" />
          <circle cx="8" cy="8" r="2" />
        </Match>
        <Match when={props.name === "gear"}>
          <path d="M6.82 3.55L6.94 1.84L9.06 1.84L9.18 3.55L10.31 4.02L11.61 2.9L13.1 4.39L11.98 5.69L12.45 6.82L14.16 6.94L14.16 9.06L12.45 9.18L11.98 10.31L13.1 11.61L11.61 13.1L10.31 11.98L9.18 12.45L9.06 14.16L6.94 14.16L6.82 12.45L5.69 11.98L4.39 13.1L2.9 11.61L4.02 10.31L3.55 9.18L1.84 9.06L1.84 6.94L3.55 6.82L4.02 5.69L2.9 4.39L4.39 2.9L5.69 4.02Z" />
          <circle cx="8" cy="8" r="2" />
        </Match>
      </Switch>
    </svg>
  );
}
