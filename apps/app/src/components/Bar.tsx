import { Dynamic, type JSX } from "@solidjs/web";
import { children, Show } from "solid-js";

import { Icon } from "./Icon";

type BarProps = {
  /** What the pane, page or dialog is. Left out where the pane needs no name. */
  title?: string;
  /** The page's own name is a 1, and the only one. A pane or dialog in it is a 2. */
  level?: 1 | 2;
  /** The heading's id: for a landmark's name, and to move focus to it. */
  id?: string;
  /** A second name beside the first: the role beside the company. */
  detail?: string;
  /** Where this page came from. */
  back?: { href: string; label: string };
  /** "wrap": the whole name, however long. "greeting": the same, larger, on a page yet to fill. */
  look?: "wrap" | "greeting";
  /** In place of a name, or after it, from the left. */
  start?: JSX.Element;
  /** Controls beside the buttons that take a line of their own on a phone. */
  below?: JSX.Element;
  /** Buttons at the end. */
  children?: JSX.Element;
};

/**
 * The bar at the top of every pane, page and dialog: its name and its buttons, at one height and in
 * one place. It stays while what is under it scrolls.
 */
export function Bar(props: BarProps) {
  // Resolved once: reading a JSX prop in `when` and again in the body would build it twice.
  const start = children(() => props.start);
  const below = children(() => props.below);
  const actions = children(() => props.children);
  /** The names in full, for the pointer. Only names people give are ever too long. */
  const full = () =>
    props.detail === undefined
      ? undefined
      : [props.title, props.detail].filter(Boolean).join(", ") || undefined;

  return (
    <div class={["bar", { "bar--wraps": props.look !== undefined }]}>
      <Show when={props.back}>
        {(back) => (
          <a class="bar__back" href={back().href} aria-label={back().label} title={back().label}>
            <Icon name="chevron-left" />
          </a>
        )}
      </Show>
      <Show when={props.title !== undefined}>
        <div class="bar__text" title={full()}>
          <Dynamic
            component={`h${props.level ?? 2}`}
            class={["bar__title", { "bar__title--greeting": props.look === "greeting" }]}
            id={props.id}
            tabindex={props.id ? "-1" : undefined}
          >
            {props.title}
          </Dynamic>
          <Show when={props.detail}>
            <span class="bar__detail">{props.detail}</span>
          </Show>
        </div>
      </Show>
      <Show when={start.toArray().length > 0}>
        <div class="bar__start">{start()}</div>
      </Show>
      <Show when={below.toArray().length > 0}>
        <div class="bar__below">{below()}</div>
      </Show>
      <Show when={actions.toArray().length > 0}>
        <div class="bar__actions">{actions()}</div>
      </Show>
    </div>
  );
}
