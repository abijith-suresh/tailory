import { createSignal, For } from "solid-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { clearToasts, toasts } from "../../lib/toast";
import type { ReviewItem } from "../../server/review";
import { click, mount, press, settle } from "../../testing/dom";

const server = vi.hoisted(() => ({
  keepChanges: vi.fn(),
  undoChanges: vi.fn(),
  undoLoggedChange: vi.fn(),
}));
vi.mock("../../server/review-functions", () => server);

const { ChangePopover } = await import("./ChangePopover");
const { createReview } = await import("./create-review");
const { ReviewBar } = await import("./ReviewBar");

const reworded = (key: string, who = "Claude"): ReviewItem => ({
  key,
  path: [key],
  version: "1",
  who: [who],
  at: "2026-11-01T00:00:00.000Z",
  name: `“New ${key}”`,
  title: "reworded this",
  label: `reworded: New ${key}`,
  before: `Old ${key}`,
  after: `New ${key}`,
  group: "reworded",
  part: null,
  section: null,
  entry: null,
  wording: { itemId: key, field: "text" },
});

const answered = (more = {}) => ({
  ok: true,
  value: { changeId: "change-1", changedSince: 0, stays: [], removed: false, ...more },
});

/** Three marks, the bar and the popover, wired the way a page wires them. */
function Harness() {
  const [items, setItems] = createSignal([reworded("a"), reworded("b"), reworded("c", "Codex")]);
  const [busy, setBusy] = createSignal(false);
  const review = createReview({
    target: () => ({ kind: "profile" }),
    items,
    busy,
    home: () => null,
    run: async (work) => {
      setBusy(true);
      const result = await work();
      // Keep and Undo take the mark away.
      const [, shown] = (server.keepChanges.mock.lastCall ?? server.undoChanges.mock.lastCall) as [
        unknown,
        { path: string[] }[],
      ];
      setItems(items().filter((item) => !shown.some(({ path }) => path[0] === item.key)));
      setBusy(false);
      return result.ok ? result.value : null;
    },
  });
  return (
    <>
      <ReviewBar review={review} chips={[]} />
      <button
        type="button"
        id="together"
        onClick={(event) =>
          review.toggle({ items: review.items(), anchor: event.currentTarget, marked: false })
        }
      />
      <button
        type="button"
        id="pair"
        onClick={(event) =>
          review.toggle({
            items: review.items().slice(0, 2),
            anchor: event.currentTarget,
            marked: false,
          })
        }
      />
      <For each={review.items()}>
        {(item) => (
          <button
            type="button"
            data-mark={item.key}
            onClick={(event) =>
              review.toggle({ items: [item], anchor: event.currentTarget, marked: true })
            }
          >
            {item.key}
          </button>
        )}
      </For>
      <ChangePopover review={review} onEdit={async () => true} />
    </>
  );
}

const mark = (key: string) => document.querySelector<HTMLElement>(`[data-mark="${key}"]`);
const popover = () => document.querySelector<HTMLElement>(".change-pop") as HTMLElement;
const button = (name: string, within: ParentNode = popover()) =>
  [...within.querySelectorAll("button")].find((element) => element.textContent === name);
const openFrom = (key: string) => {
  mark(key)?.focus();
  click(mark(key));
};
const said = () => toasts().findLast((toast) => !toast.leaving)?.message;

describe("reviewing", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearToasts();
    server.keepChanges.mockResolvedValue(answered());
    server.undoChanges.mockResolvedValue(answered());
  });

  it("opens on no answer, and gives focus back to its mark on light dismiss", async () => {
    mount(() => <Harness />);
    openFrom("b");
    expect(document.activeElement).toBe(popover());
    // The browser hides it on Escape or a click outside.
    popover().hidePopover();
    await settle();
    expect(document.activeElement).toBe(mark("b"));
  });

  it("moves to the next mark when Keep takes this one away, else the one before", async () => {
    mount(() => <Harness />);
    openFrom("b");
    click(button("Keep"));
    await settle();
    expect(mark("b")).toBeNull();
    expect(document.activeElement).toBe(mark("c"));

    server.keepChanges.mockClear();
    openFrom("c");
    click(button("Undo"));
    await settle();
    expect(document.activeElement).toBe(mark("a"));
  });

  it("undoes one of several and keeps the rest together", async () => {
    mount(() => <Harness />);
    click(document.getElementById("together"));
    const texts = () =>
      [...popover().querySelectorAll(".change-pop__was")].map((side) => side.textContent);
    expect(document.activeElement).toBe(popover());

    const undo = () => popover().querySelectorAll<HTMLElement>("li button")[1];
    undo()?.focus();
    click(undo());
    await settle();
    expect(texts()).toEqual(["BeforeOld a", "NowNew a", "BeforeOld c", "NowNew c"]);
    expect(document.activeElement).toBe(undo());

    click(button("Keep all 2"));
    await settle();
    expect(server.keepChanges.mock.lastCall?.[1]).toEqual([
      { path: ["a"], version: "1" },
      { path: ["c"], version: "1" },
    ]);
    expect(said()).toBe("Kept Claude and Codex’s changes");
    expect(popover().matches(":popover-open")).toBe(false);
  });

  it("says how many it kept while others wait", async () => {
    mount(() => <Harness />);
    click(document.getElementById("pair"));
    click(button("Keep all 2"));
    await settle();
    expect(said()).toBe("Kept 2 changes");
  });

  it("goes back to Edit when editing is cancelled, by Cancel or Escape", async () => {
    mount(() => <Harness />);
    openFrom("a");
    click(button("Edit"));
    await settle();
    expect(document.activeElement?.tagName).toBe("TEXTAREA");
    click(button("Cancel"));
    await settle();
    expect(document.activeElement).toBe(button("Edit"));

    click(button("Edit"));
    await settle();
    const closing = press("Escape");
    expect(closing.defaultPrevented).toBe(true);
    await settle();
    expect(document.activeElement).toBe(button("Edit"));
  });

  it("leaves focus where a click outside put it", async () => {
    mount(() => (
      <>
        <Harness />
        <input id="elsewhere" />
      </>
    ));
    openFrom("a");
    (document.getElementById("elsewhere") as HTMLElement).focus();
    popover().hidePopover();
    await settle();
    expect(document.activeElement?.id).toBe("elsewhere");
  });

  it("names every agent, and says what an Undo left alone", async () => {
    const { container } = mount(() => <Harness />);
    expect(container.querySelector(".stage-bar")?.textContent).toContain(
      "Claude and Codex reworded 3 bullets"
    );
    server.undoChanges.mockResolvedValue(answered({ changedSince: 1, stays: ["the headline"] }));
    click(button("Undo all", container));
    await settle();
    expect(said()).toBe(
      "Undid Claude and Codex’s changes. Some changed again since you opened this page. Your own change to the headline stays."
    );
  });
});
