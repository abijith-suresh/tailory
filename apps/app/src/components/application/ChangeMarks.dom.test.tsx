import { createSignal, For, flush } from "solid-js";
import { describe, expect, it } from "vitest";

import type { ChangeMark } from "../../server/application-page";
import { click, mount, press } from "../../testing/dom";
import { ChangePopover, createMarkFocus } from "./ChangeMarks";

const reword = (key: string): ChangeMark => ({
  kind: "reword",
  key,
  changeId: `change-${key}`,
  who: "Claude",
  at: "2026-11-01T00:00:00.000Z",
  changeLines: 1,
  line: { itemId: key, field: "text" } as unknown as ChangeMark["line"],
  itemId: key,
  field: "text",
  oldText: `Old ${key}`,
  newText: `New ${key}`,
});

/** Three marks and their popover, wired the way the application page wires them. */
function Harness() {
  const [marks, setMarks] = createSignal(["a", "b", "c"].map(reword));
  const [open, setOpen] = createSignal<{ mark: ChangeMark; anchor: HTMLElement } | null>(null);
  const focus = createMarkFocus();
  // Keep and Undo take the mark away.
  const drop = (mark: ChangeMark) => {
    setOpen(null);
    setMarks(marks().filter((other) => other.key !== mark.key));
  };
  return (
    <>
      <For each={marks()}>
        {(mark) => (
          <button
            type="button"
            data-mark={mark.key}
            onClick={(event) => setOpen({ mark, anchor: event.currentTarget })}
          >
            {mark.key}
          </button>
        )}
      </For>
      <ChangePopover
        open={open()}
        busy={false}
        focus={focus}
        onClose={() => setOpen(null)}
        onUndo={drop}
        onKeep={drop}
        onEdit={async () => {
          setOpen(null);
          return true;
        }}
      />
    </>
  );
}

const mark = (key: string) => document.querySelector<HTMLElement>(`[data-mark="${key}"]`);
const popover = () => document.querySelector<HTMLElement>(".change-pop") as HTMLElement;
const button = (name: string) =>
  [...popover().querySelectorAll("button")].find((element) => element.textContent === name);
const openFrom = (key: string) => {
  mark(key)?.focus();
  click(mark(key));
};
const microtask = () => new Promise((resolve) => queueMicrotask(() => resolve(undefined)));

describe("ChangePopover", () => {
  it("opens on Keep, and gives focus back to its mark on light dismiss", () => {
    mount(() => <Harness />);
    openFrom("b");
    expect(document.activeElement).toBe(button("Keep"));
    // The browser hides it on Escape or a click outside.
    popover().hidePopover();
    flush();
    expect(document.activeElement).toBe(mark("b"));
  });

  it("moves to the next mark when Keep takes this one away, else the one before", () => {
    mount(() => <Harness />);
    openFrom("b");
    click(button("Keep"));
    expect(mark("b")).toBeNull();
    expect(document.activeElement).toBe(mark("c"));

    openFrom("c");
    click(button("Undo"));
    expect(document.activeElement).toBe(mark("a"));
  });

  it("goes back to Edit when editing is cancelled, by Cancel or Escape", async () => {
    mount(() => <Harness />);
    openFrom("a");
    click(button("Edit"));
    await microtask();
    expect(document.activeElement?.tagName).toBe("TEXTAREA");
    click(button("Cancel"));
    await microtask();
    expect(document.activeElement).toBe(button("Edit"));

    click(button("Edit"));
    await microtask();
    const closing = press("Escape");
    expect(closing.defaultPrevented).toBe(true);
    await microtask();
    expect(document.activeElement).toBe(button("Edit"));
  });

  it("leaves focus where a click outside put it", () => {
    mount(() => (
      <>
        <Harness />
        <input id="elsewhere" />
      </>
    ));
    openFrom("a");
    (document.getElementById("elsewhere") as HTMLElement).focus();
    popover().hidePopover();
    flush();
    expect(document.activeElement?.id).toBe("elsewhere");
  });
});
