import { createSignal, For, flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { MarkPlace } from "../../lib/pdf-marks";
import type { Reviewable } from "../../lib/review-steps";
import { clearToasts, toasts } from "../../lib/toast";
import { click, mount as mountIn, press, settle } from "../../testing/dom";

const server = vi.hoisted(() => ({
  keepChanges: vi.fn(),
  undoChanges: vi.fn(),
  undoLoggedChange: vi.fn(),
}));
vi.mock("../../server/review-functions", () => server);

const { ChangePopover } = await import("./ChangePopover");
const { createReview } = await import("./create-review");
const { markKeys } = await import("./mark-focus");
const { ReviewBar } = await import("./ReviewBar");

const reworded = (key: string, more: Partial<Reviewable> = {}): Reviewable => ({
  key,
  path: [key],
  version: "1",
  who: ["Claude"],
  at: "2026-11-01T00:00:00.000Z",
  facts: [],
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
  step: key,
  ...more,
});

const answered = (more = {}) => ({
  ok: true,
  value: { changeId: "change-1", changedSince: 0, stays: [], removed: false, ...more },
});

const THREE = [reworded("a"), reworded("b"), reworded("c", { who: ["Codex"] })];
/** Two decided together, then one that never prints. */
const MIXED = [
  reworded("a", { step: "pair" }),
  reworded("b", { step: "pair" }),
  reworded("c"),
  reworded("off", { title: "added the photo" }),
];
/** An application an agent started. */
const STARTED = reworded("id", {
  title: "added this application",
  label: "added this application",
  before: null,
  after: null,
  group: null,
  wording: null,
});
/** The changes print one under the other, in the order of the alphabet. */
const placeOf = ({ key }: Reviewable): MarkPlace | null =>
  key.length > 1
    ? null
    : {
        kind: "line",
        boxes: [{ page: 0, left: 0, top: key.charCodeAt(0) / 200, width: 1, height: 0.01 }],
      };

/** Whether the page is being drawn, and so doesn't say where anything on it shows. */
const [drawing, setDrawn] = createSignal(false);
const setDrawing = (value: boolean) => {
  setDrawn(value);
  flush();
};

/** Takes what an agent writes next. */
let arrive: (items: Reviewable[]) => void;

/** The marks, the bar and the popover, wired the way a page wires them. */
function Harness(own: { items?: Reviewable[] }) {
  const [items, setItems] = createSignal(own.items ?? THREE);
  const [busy, setBusy] = createSignal(false);
  arrive = setItems;
  const review = createReview({
    target: () => ({ kind: "profile" }),
    items,
    placeOf: (item) => (drawing() && item.key.length === 1 ? undefined : placeOf(item)),
    busy,
    drawn: () => !drawing(),
    home: () => null,
    run: async (work) => {
      setBusy(true);
      const result = await work();
      // Keep and Undo take the mark away.
      const gone = [answers(), answers(server.undoChanges)].flat(2);
      if (result.ok) setItems(items().filter(({ key }) => !gone.includes(key)));
      setBusy(false);
      return result.ok ? result.value : null;
    },
  });
  return (
    <>
      <ReviewBar review={review} />
      <For
        each={review.steps().filter(({ places }) => places.length > 0)}
        keyed={(step) => step.key}
      >
        {(step) => (
          <button
            type="button"
            data-mark={markKeys(step().items)}
            onClick={() => review.toggle(step())}
          >
            {step().key}
          </button>
        )}
      </For>
      <ChangePopover review={review} onEdit={async () => true} />
    </>
  );
}

const mark = (key: string) =>
  [...document.querySelectorAll<HTMLElement>("[data-mark]")].find((element) =>
    element.dataset.mark?.split("\n").includes(key)
  ) ?? null;
const popover = () => document.querySelector<HTMLElement>(".change-pop") as HTMLElement;
const bar = () => document.querySelector<HTMLElement>(".stage-bar") as HTMLElement;
const isOpen = () => popover().matches(":popover-open");
const button = (name: string, within: ParentNode = popover()) =>
  [...within.querySelectorAll("button")].find(
    (element) => (element.getAttribute("aria-label") ?? element.textContent) === name
  );
const openFrom = (key: string) => {
  mark(key)?.focus();
  click(mark(key));
};
/** What it says that the page beside it doesn't. */
const texts = () =>
  [...popover().querySelectorAll(".change-pop__was:not(.change-pop__was--printed)")].map(
    (side) => side.textContent
  );
/** What it says too where the page is too small to read. */
const printed = () =>
  [...popover().querySelectorAll(".change-pop__was--printed")].map((side) => side.textContent);
const said = () => toasts().findLast((toast) => !toast.leaving)?.message;
/** What a screen reader is told. */
const told = () => bar()?.querySelector("[role=status]")?.textContent;
const count = () => bar()?.querySelector(".stage-bar__count")?.textContent;
const isMain = (name: string) => button(name, bar())?.classList.contains("button--primary");
const answers = (mock = server.keepChanges) =>
  mock.mock.calls.map(([, shown]) => shown.map(({ path }: { path: string[] }) => path[0]));

let dispose = () => {};
const mount = (code: Parameters<typeof mountIn>[0]) => {
  ({ dispose } = mountIn(code));
};
// What listens on the window would go on into the next test.
afterEach(() => dispose());

beforeEach(() => {
  vi.clearAllMocks();
  clearToasts();
  setDrawing(false);
  server.keepChanges.mockResolvedValue(answered());
  server.undoChanges.mockResolvedValue(answered());
  // jsdom doesn't scroll.
  Element.prototype.scrollTo = vi.fn();
});

describe("reviewing", () => {
  it("opens on no answer, and gives focus back to its mark on light dismiss", async () => {
    mount(() => <Harness />);
    openFrom("b");
    expect(document.activeElement).toBe(popover());
    // The browser hides it on Escape or a click outside.
    popover().hidePopover();
    await settle();
    expect(document.activeElement).toBe(mark("b"));
  });

  it("stays closed when the page changes just as it is dismissed", async () => {
    mount(() => <Harness />);
    openFrom("b");
    popover().hidePopover();
    // Before the browser has said so.
    arrive([...THREE, reworded("d")]);
    flush();
    expect(isOpen()).toBe(false);
    await settle();
    expect(isOpen()).toBe(false);
    expect(document.activeElement).toBe(mark("b"));
    openFrom("b");
    expect(isOpen()).toBe(true);
  });

  it("goes on to the next change on Keep and on Undo, round to the first, until none is left", async () => {
    mount(() => <Harness />);
    openFrom("b");
    click(button("Keep"));
    await settle();
    expect(mark("b")).toBeNull();
    expect(texts()).toEqual(["BeforeOld c"]);
    expect(document.activeElement).toBe(popover());

    click(button("Undo"));
    await settle();
    expect(texts()).toEqual(["BeforeOld a"]);

    click(button("Keep"));
    await settle();
    expect(isOpen()).toBe(false);
    expect(bar()).toBeNull();
    expect(answers()).toEqual([["b"], ["a"]]);
    expect(answers(server.undoChanges)).toEqual([["c"]]);
  });

  it("goes back to the change when the answer didn’t get through", async () => {
    mount(() => <Harness />);
    openFrom("b");
    server.keepChanges.mockResolvedValue({ ok: false, error: "No" });
    click(button("Keep"));
    await settle();
    expect(texts()).toEqual(["BeforeOld b"]);
  });

  it("undoes one of several and keeps the rest together", async () => {
    const together = THREE.map((item) => ({ ...item, step: "all" }));
    mount(() => <Harness items={together} />);
    openFrom("a");
    expect(document.activeElement).toBe(popover());

    const undo = () => popover().querySelectorAll<HTMLElement>("li button")[1];
    undo()?.focus();
    click(undo());
    await settle();
    expect(texts()).toEqual(["BeforeOld a", "BeforeOld c"]);
    expect(document.activeElement).toBe(undo());

    click(button("Keep all 2"));
    await settle();
    expect(server.keepChanges.mock.lastCall?.[1]).toEqual([
      { path: ["a"], version: "1" },
      { path: ["c"], version: "1" },
    ]);
    expect(said()).toBe("Kept Claude and Codex’s changes");
    expect(isOpen()).toBe(false);
  });

  it("says how many it kept while others wait", async () => {
    mount(() => <Harness items={MIXED} />);
    openFrom("a");
    click(button("Keep all 2"));
    await settle();
    expect(said()).toBe("Kept 2 changes");
  });

  it("doesn’t take the second click of a double click for an answer to the next change", async () => {
    mount(() => <Harness />);
    openFrom("a");
    const twice = new MouseEvent("click", { bubbles: true, detail: 2 });
    click(button("Keep"));
    await settle();
    button("Keep")?.dispatchEvent(twice);
    await settle();
    expect(answers()).toEqual([["a"]]);
    expect(texts()).toEqual(["BeforeOld b"]);
  });

  it("takes no answer to everything from the second click of a double click", async () => {
    mount(() => <Harness />);
    const twice = () => new MouseEvent("click", { bubbles: true, detail: 2 });
    for (const name of ["Keep all", "Undo all"]) button(name, bar())?.dispatchEvent(twice());
    await settle();
    expect(answers()).toEqual([]);
    expect(answers(server.undoChanges)).toEqual([]);
  });

  it("opens the first change on a double click on Review, and stays on it", async () => {
    mount(() => <Harness />);
    click(button("Review", bar()));
    // The press of the second click is outside the popover, which closes it.
    popover().hidePopover();
    await settle();
    button("Next change", bar())?.dispatchEvent(
      new MouseEvent("click", { bubbles: true, detail: 2 })
    );
    await settle();
    expect(isOpen()).toBe(true);
    expect(count()).toBe("1 of 3");
    expect(answers()).toEqual([]);
  });

  it("says the new words too, for a page too small to read", () => {
    mount(() => <Harness />);
    openFrom("a");
    expect(texts()).toEqual(["BeforeOld a"]);
    expect(printed()).toEqual(["NowNew a"]);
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
    mount(() => <Harness />);
    expect(bar().textContent).toContain("Claude and Codex reworded 3 bullets");
    server.undoChanges.mockResolvedValue(answered({ changedSince: 1, stays: ["the headline"] }));
    click(button("Undo all", bar()));
    await settle();
    expect(said()).toBe(
      "Undid Claude and Codex’s changes. Some changed again since you opened this page. Your own change to the headline stays."
    );
  });
});

describe("an application an agent started", () => {
  it("stays on Undo all, which leaves its start to answer", async () => {
    mount(() => <Harness items={[...THREE, STARTED]} />);
    click(button("Undo all", bar()));
    await settle();
    expect(answers(server.undoChanges)).toEqual([["a", "b", "c"]]);
    expect(said()).toBe("Undid 3 changes");
    expect(bar().textContent).toContain("added this application");
    expect(button("Undo", bar())).toBeUndefined();
    expect(isMain("Review")).toBe(true);
  });

  it("is deleted only by a button that says so, last of all, and by no key", async () => {
    mount(() => <Harness items={[STARTED, ...THREE]} />);
    click(button("Review", bar()));
    click(button("Previous change", bar()));
    expect(count()).toBe("4 of 4");
    expect(button("Undo")).toBeUndefined();
    press("u");
    await settle();
    expect(answers(server.undoChanges)).toEqual([]);

    server.undoChanges.mockResolvedValue(answered({ removed: true }));
    expect(button("Delete application")?.classList).toContain("button--danger");
    click(button("Delete application"));
    await settle();
    expect(answers(server.undoChanges)).toEqual([["id"]]);
    // It says all that the page showed, as all of it goes too.
    expect(server.undoChanges.mock.lastCall?.[2]).toHaveLength(4);
    expect(isOpen()).toBe(false);
    expect(toasts().at(-1)).toMatchObject({
      message: "Application deleted",
      action: { label: "Undo" },
    });
  });

  it("isn’t gone on to after an Undo, where a click could delete it", async () => {
    mount(() => <Harness items={[reworded("a"), STARTED]} />);
    openFrom("a");
    click(button("Undo"));
    await settle();
    expect(isOpen()).toBe(false);
    expect(bar().textContent).toContain("added this application");
  });

  it("is gone on to after a Keep", async () => {
    mount(() => <Harness items={[reworded("a"), STARTED]} />);
    openFrom("a");
    click(button("Keep"));
    await settle();
    expect(button("Delete application")).toBeDefined();
  });
});

describe("stepping", () => {
  it("starts from Review, which is the main button until a change was looked at", async () => {
    mount(() => <Harness items={MIXED} />);
    expect(isMain("Review")).toBe(true);
    expect(isMain("Keep all")).toBe(false);
    expect(count()).toBeUndefined();

    click(button("Review", bar()));
    expect(isOpen()).toBe(true);
    expect(count()).toBe("1 of 3");
    expect(button("Review", bar())).toBeUndefined();
    // The popover has the main button.
    expect(isMain("Keep all")).toBe(false);
    click(button("Next change", bar()));
    click(button("Next change", bar()));
    expect(count()).toBe("3 of 3");
    popover().hidePopover();
    await settle();
    // All of it was looked at.
    expect(isMain("Keep all")).toBe(true);

    // One that changed again wasn't, nor was one that is new.
    arrive(MIXED.map((item) => (item.key === "c" ? { ...item, version: "2" } : item)));
    await settle();
    expect(isMain("Keep all")).toBe(false);
  });

  it("counts places, not changes, and has what doesn’t print last, with what it says", () => {
    mount(() => <Harness items={MIXED} />);
    click(button("Review", bar()));
    expect(texts()).toEqual(["BeforeOld a", "BeforeOld b"]);
    click(button("Previous change", bar()));
    expect(count()).toBe("3 of 3");
    expect(texts()).toEqual(["BeforeOld off", "NowNew off"]);
    expect(button("See 1 change not on the page", bar())?.getAttribute("aria-expanded")).toBe(
      "true"
    );
  });

  it("goes by the arrow keys, and answers by K and U", async () => {
    mount(() => <Harness />);
    openFrom("a");
    expect(press("ArrowDown").defaultPrevented).toBe(true);
    expect(texts()).toEqual(["BeforeOld b"]);
    press("ArrowUp");
    press("ArrowUp");
    expect(texts()).toEqual(["BeforeOld c"]);
    press("k");
    await settle();
    expect(answers()).toEqual([["c"]]);
    expect(texts()).toEqual(["BeforeOld a"]);
    press("U");
    await settle();
    expect(answers(server.undoChanges)).toEqual([["a"]]);
  });

  it("leaves the keys alone while nothing is open, in a field, with a modifier or held down", async () => {
    mount(() => (
      <>
        <Harness />
        <input id="field" />
      </>
    ));
    for (const key of ["ArrowDown", "k", "u"]) expect(press(key).defaultPrevented).toBe(false);
    openFrom("a");
    const field = document.getElementById("field");
    for (const key of ["ArrowDown", "k", "u"])
      expect(press(key, {}, field).defaultPrevented).toBe(false);
    for (const held of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }, { repeat: true }])
      expect(press("k", held).defaultPrevented).toBe(false);
    click(button("Edit"));
    await settle();
    press("k");
    press("ArrowDown");
    await settle();
    expect(document.activeElement?.tagName).toBe("TEXTAREA");
    expect(answers()).toEqual([]);
  });

  it("tells a screen reader which change it is on", async () => {
    mount(() => <Harness items={MIXED} />);
    expect(told()).toBe("");
    click(button("Review", bar()));
    expect(told()).toBe("Change 1 of 3: 2 changes: Claude reworded: New a; Claude reworded: New b");
    press("ArrowDown");
    expect(told()).toBe("Change 2 of 3: Claude reworded: New c");
    press("k");
    await settle();
    expect(told()).toMatch(/^Change 2 of 2: /);
  });

  it("leaves what is open as it is when another change arrives, and out of the answer", async () => {
    mount(() => <Harness items={MIXED} />);
    openFrom("a");
    arrive([...MIXED, reworded("d", { step: "pair" })]);
    await settle();
    expect(texts()).toEqual(["BeforeOld a", "BeforeOld b"]);
    click(button("Keep all 2"));
    await settle();
    expect(answers()).toEqual([["a", "b"]]);
  });

  it("stays open on what is left of a step while the page is drawn again", async () => {
    mount(() => <Harness items={MIXED} />);
    openFrom("a");
    setDrawing(true);
    click(popover().querySelector("li button"));
    await settle();
    expect(texts()).toEqual(["BeforeOld b"]);
    expect(isOpen()).toBe(true);
    expect(count()).toBe("1 of 3");
  });

  it("goes on once the page is drawn, from an answer given before it was", async () => {
    setDrawing(true);
    mount(() => <Harness items={MIXED} />);
    click(button("See 1 change not on the page", bar()));
    click(button("Undo"));
    await settle();
    expect(isOpen()).toBe(false);
    setDrawing(false);
    arrive(MIXED.slice(0, 3));
    await settle();
    expect(texts()).toEqual(["BeforeOld a", "BeforeOld b"]);
  });

  it("takes the next answer once the page is drawn, or doesn't get drawn", async () => {
    mount(() => <Harness />);
    openFrom("a");
    setDrawing(true);
    click(button("Keep"));
    await settle();
    expect(texts()).toEqual(["BeforeOld b"]);
    expect(button("Keep")?.disabled).toBe(true);
    setDrawing(false);
    await settle();
    expect(button("Keep")?.disabled).toBe(false);

    setDrawing(true);
    click(button("Keep"));
    await settle();
    expect(button("Keep")?.disabled).toBe(true);
    await vi.waitFor(() => expect(button("Keep")?.disabled).toBe(false), 2000);
  });

  it("asks for Undo and Keep only, with one change", async () => {
    mount(() => <Harness items={[reworded("a")]} />);
    expect(button("Keep", bar())).toBeDefined();
    expect(button("Undo", bar())).toBeDefined();
    click(button("Review", bar()));
    expect(count()).toBeUndefined();
    click(button("Keep"));
    await settle();
    expect(bar()).toBeNull();
  });

  it("points out new facts in the bar and beside the change", () => {
    const facts = ["6%", "Globex"];
    mount(() => <Harness items={[reworded("a", { facts }), reworded("b", { facts: ["6%"] })]} />);
    expect(bar().textContent).toContain("2 new facts");
    openFrom("a");
    expect(popover().textContent).toContain("New facts: 6% and Globex");
    press("ArrowDown");
    expect(popover().textContent).toContain("New fact: 6%");
  });
});
