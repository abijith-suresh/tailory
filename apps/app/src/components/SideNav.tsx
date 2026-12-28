import {
  createEffect,
  createMemo,
  createSignal,
  For,
  flush,
  onCleanup,
  onSettled,
  Show,
} from "solid-js";

import { followPointer, swallowClick } from "../lib/drag";
import { arrive, createGlide, flip, play, prefersReducedMotion } from "../lib/motion";
import { Icon } from "./Icon";
import { Menu } from "./Menu";

export type SideNavItem = {
  /** Which item it is: `work`, or `basics`. */
  key: string;
  href: string;
  label: string;
  /** What there is to say about it, such as "1 left out". */
  note?: string;
  /** An agent changed it, and that waits for the person. */
  changed?: boolean;
  /** It holds its place at the start of the list: Basics, and Job in Tailor. */
  fixed?: boolean;
};

type SideNavProps = {
  /** Names the landmark: "Profile sections". */
  label: string;
  items: readonly SideNavItem[];
  /** The key of the current item. */
  current?: string;
  /**
   * An item changes what this page shows, so its link is taken over and this is called. Without
   * it the rows aren't links: the list is only there to be put in order.
   */
  onSelect?: (key: string) => void;
  /** Moves a row to place `to`, counted among those that move. It has to show at once. */
  onMove?: (key: string, to: number) => void;
  /** What isn't in the list yet, offered under "Add section". */
  add?: readonly { key: string; label: string }[];
  onAdd?: (key: string) => void;
  class?: string;
};

/** How far the pointer goes, in pixels, before a press is a drag. */
const SLOP = 4;
/** How near the top or bottom of what scrolls the list a held row makes it scroll, and how fast. */
const EDGE = 40;
const SPEED = 8;

type Press = {
  key: string;
  row: HTMLElement;
  x: number;
  y: number;
  /** Where the pointer holds the row, from its top. */
  grab: number;
  dragging: boolean;
  stop: () => void;
  frame: number;
};

/** What scrolls the list, when something other than the window does. */
const scrollerOf = (element: Element) => {
  for (let node = element.parentElement; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node);
    if (/auto|scroll/.test(overflowY) && node.scrollHeight > node.clientHeight) return node;
  }
  return null;
};

/**
 * The left navigation of the section editor, and the one list the sections are put in order in.
 * The current item has the neutral tint and a cobalt bar, which slide to the next and travel with
 * their row; on phones it becomes a row of chips that scrolls sideways.
 *
 * A row moves by dragging it (a mouse from anywhere on it, a finger from its grip), from the menu
 * on its grip, or with Alt and the up and down arrows.
 */
export function SideNav(props: SideNavProps) {
  let nav: HTMLElement | undefined;
  let list: HTMLUListElement | undefined;
  const current = () => list?.querySelector<HTMLElement>('a:not([aria-current="false"])');

  /** The row the pointer holds, and the place it would drop to. */
  const [held, setHeld] = createSignal<{ key: string; to: number } | null>(null);
  const [said, setSaid] = createSignal("");
  const movable = () => props.items.filter((item) => !item.fixed);
  const canMove = () => Boolean(props.onMove) && movable().length > 1;
  const placeOf = (key: string) => movable().findIndex((item) => item.key === key);

  /** The items as they show: the held one in the place it would drop to. */
  const shown = createMemo(() => {
    const holding = held();
    if (!holding) return props.items;
    const rows = movable();
    const at = rows.findIndex((item) => item.key === holding.key);
    if (at < 0) return props.items;
    rows.splice(holding.to, 0, ...rows.splice(at, 1));
    return [...props.items.filter((item) => item.fixed), ...rows];
  });

  /** Says where a row is now: "Projects, 3 of 9". */
  const announce = (key: string) => {
    const at = props.items.findIndex((item) => item.key === key);
    const item = props.items[at];
    if (item) setSaid(`${item.label}, ${at + 1} of ${props.items.length}`);
  };

  // ── Moving by the keyboard and the menu ──────────────────────────────────────────────────

  const step = (key: string, by: -1 | 1) => {
    const to = placeOf(key) + by;
    if (!list || to < 0 || to >= movable().length) return;
    const focused = document.activeElement as HTMLElement | null;
    void flip(list, () => {
      props.onMove?.(key, to);
      flush();
    });
    // Moving an element in the page takes its focus away.
    if (focused && list.contains(focused)) {
      focused.focus({ preventScroll: true });
      focused.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    }
    announce(key);
  };

  const onKeyDown = (key: string, event: KeyboardEvent) => {
    if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    if ((event.target as Element).closest('[role="menu"]')) return;
    event.preventDefault();
    step(key, event.key === "ArrowUp" ? -1 : 1);
  };

  // ── Dragging ──────────────────────────────────────────────────────────────────────────────

  let press: Press | null = null;

  /** Puts the held row under the pointer, and the others out of its way. */
  const place = () => {
    if (!press?.dragging || !list) return;
    const { row, key } = press;
    const slots = [...list.querySelectorAll<HTMLElement>("[data-movable]")].map(
      (element) => element.offsetTop
    );
    const [first, last] = [slots[0] ?? 0, slots.at(-1) ?? 0];
    const wanted = press.y - press.grab - list.getBoundingClientRect().top;
    const top = Math.max(first, Math.min(last, wanted));
    const to = slots.reduce(
      (best, slot, index) => (Math.abs(slot - top) < Math.abs(slots[best] - top) ? index : best),
      0
    );
    const follow = () => {
      row.style.translate = `0 ${top - row.offsetTop}px`;
    };
    if (to === held()?.to) return follow();
    void flip(
      list,
      () => {
        setHeld({ key, to });
        flush();
        follow();
      },
      { except: row }
    );
  };

  /** Scrolls what holds the list while the row is held near its edge. */
  const autoScroll = () => {
    if (!press?.dragging || !list) return;
    const scroller = scrollerOf(list);
    if (scroller) {
      const box = scroller.getBoundingClientRect();
      // A bar stays along the top of what scrolls, over the rows.
      const top = Math.max(box.top, 0) + (scroller.querySelector(".bar")?.clientHeight ?? 0);
      const bottom = Math.min(box.bottom, window.innerHeight);
      if (press.y < top + EDGE) scroller.scrollTop -= SPEED;
      else if (press.y > bottom - EDGE) scroller.scrollTop += SPEED;
    }
    place();
    press.frame = requestAnimationFrame(autoScroll);
  };

  const start = () => {
    if (!press) return;
    const { row, key } = press;
    press.grab = press.y - row.getBoundingClientRect().top;
    press.dragging = true;
    // Still sliding from an earlier move: the pointer has it now.
    for (const animation of row.getAnimations?.() ?? []) animation.cancel();
    document.documentElement.classList.add("side-dragging");
    setHeld({ key, to: placeOf(key) });
    flush();
  };

  /** Lets the row go: where it is held, or with `drop` false, back where it was. */
  const release = (drop: boolean) => {
    const current = press;
    if (!current) return;
    press = null;
    current.stop();
    cancelAnimationFrame(current.frame);
    if (!current.dragging) return;
    document.documentElement.classList.remove("side-dragging");
    const { row, key } = current;
    const to = held()?.to;
    const from = placeOf(key);
    const moves = drop && to !== undefined && from >= 0 && to !== from;
    const top = row.getBoundingClientRect().top;
    const focused = row.querySelector<HTMLElement>(":focus-visible");
    const settle = () => {
      setHeld(null);
      row.style.translate = "";
      if (moves) props.onMove?.(key, to);
      flush();
      const by = top - row.getBoundingClientRect().top;
      if (by && !prefersReducedMotion()) {
        // It stays over the others until it has landed.
        row.dataset.landing = "";
        const slide = [{ translate: `0 ${by}px` }, { translate: "0 0" }];
        void play(row, slide, { duration: "enter" }).then(() => {
          delete row.dataset.landing;
        });
      }
    };
    if (list) void flip(list, settle, { except: row });
    else settle();
    focused?.focus({ preventScroll: true });
    if (moves) announce(key);
  };

  const onPointerDown = (key: string, event: PointerEvent) => {
    const target = event.target as Element;
    if (press || event.button !== 0 || target.closest('[role="menu"]')) return;
    const row = event.currentTarget as HTMLElement;
    const grip = row.querySelector(".sidenav__grip");
    // A row of chips has no grips, and nothing to drag.
    if (!grip || grip.checkVisibility?.() === false) return;
    // A finger on the row itself is scrolling the list.
    if (event.pointerType !== "mouse" && !grip.contains(target)) return;
    const { clientX: x, clientY: y } = event;
    const started: Press = { key, row, x, y, grab: 0, dragging: false, frame: 0, stop: () => {} };
    press = started;
    started.stop = followPointer(
      {
        move: (move) => {
          started.y = move.clientY;
          if (!started.dragging) {
            if (Math.hypot(move.clientX - x, move.clientY - y) < SLOP) return;
            start();
            started.frame = requestAnimationFrame(autoScroll);
          }
          move.preventDefault();
          place();
        },
        drop: () => {
          if (started.dragging) swallowClick();
          release(true);
        },
        cancel: () => release(false),
      },
      event.pointerId
    );
  };

  // What is on the page can change under a drag, by an agent or a way to somewhere else. Not at
  // once: an effect can't move the page's elements itself.
  createEffect(
    () => props.current,
    (_current, before) => {
      if (before !== undefined && press) queueMicrotask(() => release(false));
    }
  );
  createEffect(
    () => movable().map((item) => item.key),
    (keys) => {
      if (!press?.dragging) return;
      const { key } = press;
      queueMicrotask(() => {
        if (!keys.includes(key)) release(false);
        else place();
      });
    }
  );
  onCleanup(() => {
    if (!press) return;
    press.stop();
    cancelAnimationFrame(press.frame);
    press = null;
    document.documentElement.classList.remove("side-dragging");
  });

  // ── The current item ──────────────────────────────────────────────────────────────────────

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
      // By where they are on the screen: a link's offset is counted from its own row.
      const box = link.getBoundingClientRect();
      const middle = nav.getBoundingClientRect().left + nav.clientWidth / 2;
      nav.scrollLeft += box.left + box.width / 2 - middle;
    }
  });

  const content = (item: () => SideNavItem) => (
    <>
      <span class="sidenav__label">
        {item().label}
        <Show when={item().changed}>
          <span class="sidenav__changed">
            <span class="visually-hidden"> changes to review</span>
          </span>
        </Show>
      </span>
      <Show when={item().note}>
        <span class="sidenav__note">{item().note}</span>
      </Show>
    </>
  );

  return (
    <nav
      ref={(element) => {
        nav = element;
        arrive(element);
      }}
      class={["sidenav", props.class]}
      aria-label={props.label}
    >
      <ul
        ref={(element) => {
          list = element;
        }}
        class="sidenav__list"
      >
        <For each={shown()} keyed={(item) => item.key}>
          {(item) => {
            const moves = () => canMove() && !item().fixed;
            return (
              <li
                class={["sidenav__row", { "sidenav__row--held": held()?.key === item().key }]}
                data-flip-key={item().key}
                data-movable={moves() ? "" : undefined}
                onPointerDown={(event) => onPointerDown(item().key, event)}
                onKeyDown={(event) => {
                  if (moves()) onKeyDown(item().key, event);
                }}
              >
                <Show
                  when={props.onSelect}
                  fallback={<div class="sidenav__link">{content(item)}</div>}
                >
                  <a
                    class="sidenav__link"
                    href={item().href}
                    draggable="false"
                    aria-current={item().key === props.current ? "true" : "false"}
                    aria-keyshortcuts={moves() ? "Alt+ArrowUp Alt+ArrowDown" : undefined}
                    onClick={(event) => {
                      event.preventDefault();
                      props.onSelect?.(item().key);
                    }}
                  >
                    <i class="here" />
                    {content(item)}
                  </a>
                </Show>
                <Show when={moves()}>
                  <Menu
                    align="end"
                    triggerClass="sidenav__grip"
                    triggerLabel={`Move ${item().label}`}
                    trigger={<Icon name="grip" />}
                    items={[
                      {
                        label: "Move up",
                        keys: "Alt ↑",
                        disabled: placeOf(item().key) === 0,
                        onSelect: () => step(item().key, -1),
                      },
                      {
                        label: "Move down",
                        keys: "Alt ↓",
                        disabled: placeOf(item().key) === movable().length - 1,
                        onSelect: () => step(item().key, 1),
                      },
                    ]}
                  />
                </Show>
              </li>
            );
          }}
        </For>
      </ul>
      <Show when={props.add?.length}>
        <Menu
          triggerClass="sidenav__link sidenav__add"
          trigger={
            <>
              <Icon name="plus" />
              Add section
            </>
          }
          items={(props.add ?? []).map(({ key, label }) => ({
            label,
            onSelect: () => props.onAdd?.(key),
          }))}
        />
      </Show>
      <Show when={props.onMove}>
        <p class="visually-hidden" aria-live="assertive">
          {said()}
        </p>
      </Show>
    </nav>
  );
}
