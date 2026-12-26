import { createSignal, For, flush } from "solid-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { clearToasts, toasts } from "../../lib/toast";
import type { ReviewItem } from "../../server/review";
import { click, mount, press } from "../../testing/dom";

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
const settle = async () => {
  await new Promise((resolve) => setTimeout(resolve, 0));
  flush();
};
const said = () => toasts().findLast((toast) => !toast.leaving)?.message;

describe("reviewing", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearToasts();
    server.keepChanges.mockResolvedValue(answered());
    server.undoChanges.mockResolvedValue(answered());
  });

  it("opens on Keep, and gives focus back to its mark on light dismiss", () => {
    mount(() => <Harness />);
    openFrom("b");
    expect(document.activeElement).toBe(button("Keep"));
    // The browser hides it on Escape or a click outside.
    popover().hidePopover();
    flush();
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

  it("stays open on the next change until each has its answer", async () => {
    mount(() => <Harness />);
    click(document.getElementById("together"));
    const keeps = () => [...popover().querySelectorAll<HTMLElement>("[data-autofocus]")];
    const titles = () =>
      [...popover().querySelectorAll(".change-pop__was")].map((side) => side.textContent);
    expect(document.activeElement).toBe(keeps()[0]);

    keeps()[1]?.focus();
    click(keeps()[1]);
    await settle();
    expect(titles()).toEqual(["BeforeOld a", "NowNew a", "BeforeOld c", "NowNew c"]);
    expect(document.activeElement).toBe(keeps()[1]);

    // The last in the list: the one before it is next.
    click(keeps()[1]);
    await settle();
    expect(titles()).toEqual(["BeforeOld a", "NowNew a"]);
    expect(document.activeElement).toBe(keeps()[0]);

    click(keeps()[0]);
    await settle();
    expect(popover().matches(":popover-open")).toBe(false);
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

  it("names every agent, and says what an Undo left alone", async () => {
    const { container } = mount(() => <Harness />);
    expect(container.querySelector(".stage-bar")?.textContent).toContain(
      "Claude and Codex reworded 3 lines"
    );
    server.undoChanges.mockResolvedValue(answered({ changedSince: 1, stays: ["the headline"] }));
    click(button("Undo all", container));
    await settle();
    expect(said()).toBe(
      "Undid Claude and Codex’s changes. Some changed again since you opened this page. Your own change to the headline stays."
    );
  });
});
