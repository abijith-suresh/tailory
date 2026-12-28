import { createEffect, For, onSettled, Show } from "solid-js";

import { arrive, createGlide } from "../lib/motion";

export type SideNavItem = {
  /** Which item it is: `work`, or `general`. */
  key: string;
  href: string;
  label: string;
  /** Beside the label: entries in the section ("5"), or kept of total in Tailor ("3/4"). */
  count?: string | number;
  /** An agent changed it, and that waits for the person. */
  changed?: boolean;
};

type SideNavProps = {
  /** Names the landmark: "Profile sections", "Settings". */
  label: string;
  items: readonly SideNavItem[];
  /** The key of the current item. */
  current: string;
  /**
   * For items that change what this page shows instead of going to another: the link is taken
   * over and this is called.
   */
  onSelect?: (key: string) => void;
  class?: string;
  listClass?: string;
};

/**
 * The left navigation of the section editor and Settings. The current item has the neutral tint
 * and a cobalt bar, which slide to the next; on phones it becomes a row of chips that scrolls
 * sideways. Each row carries its `data-flip-key`, so a list that re-orders can slide them.
 */
export function SideNav(props: SideNavProps) {
  let nav: HTMLElement | undefined;
  let list: HTMLUListElement | undefined;
  const current = () => list?.querySelector<HTMLElement>('a:not([aria-current="false"])');

  createGlide(
    () => props.current,
    () => current()?.querySelector(".here")
  );

  // Back and Forward can choose an item that is scrolled out of sight.
  createEffect(
    () => props.current,
    (_key, before) => {
      if (before !== undefined) {
        current()?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
      }
    }
  );

  // On phones the items are a row of chips: start with the current one in view.
  onSettled(() => {
    const link = current();
    if (nav && link && nav.scrollWidth > nav.clientWidth) {
      nav.scrollLeft = link.offsetLeft - nav.clientWidth / 2 + link.offsetWidth / 2;
    }
  });

  return (
    <nav
      ref={(element) => {
        nav = element;
      }}
      class={["sidenav", props.class]}
      aria-label={props.label}
    >
      <ul
        ref={(element) => {
          list = element;
          arrive(element);
        }}
        class={["sidenav__list", props.listClass]}
      >
        <For each={props.items} keyed={(item) => item.key}>
          {(item) => (
            <li data-flip-key={item().key}>
              <a
                class="sidenav__link"
                href={item().href}
                aria-current={
                  item().key !== props.current ? "false" : props.onSelect ? "true" : "page"
                }
                onClick={(event) => {
                  if (!props.onSelect) return;
                  event.preventDefault();
                  props.onSelect(item().key);
                }}
              >
                <i class="here" />
                <span class="sidenav__label">
                  {item().label}
                  <Show when={item().changed}>
                    <span class="sidenav__changed">
                      <span class="visually-hidden"> changes to review</span>
                    </span>
                  </Show>
                </span>
                <Show when={item().count !== undefined && item().count !== ""}>
                  <span class="sidenav__count">{item().count}</span>
                </Show>
              </a>
            </li>
          )}
        </For>
      </ul>
    </nav>
  );
}
