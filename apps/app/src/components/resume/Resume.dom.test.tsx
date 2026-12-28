import { createMemo } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { DrawnPage } from "../../lib/pdf-pages";
import { mount } from "../../testing/dom";
import type { Drawing } from "./drawing";
import { mapPrint, type Part } from "./print-map";
import { Resume } from "./Resume";

// A page of 100 by 100, on the screen and on paper: one entry, from 20 down.
const run = { page: 0, text: "Cartwheel", left: 0.2, top: 0.3, width: 0.5, height: 0.04 };
const drawing = (): Drawing => {
  const page: DrawnPage = {
    number: 1,
    canvas: document.createElement("canvas"),
    width: 100,
    height: 100,
    runs: [run],
    look: "",
  };
  const print: Parameters<typeof mapPrint>[0] = {
    pageSize: [100, 100],
    margins: [20, 10, 20, 10],
    blocks: [{ page: 1, top: 30, section: "work", item: "a" }],
    inline: [],
  };
  return {
    pages: () => [page],
    of: () => ({ pdf: "", ...print }),
    map: createMemo(() => mapPrint(print, [run])),
    failed: () => false,
    showAt: () => {},
  };
};

const at = (type: string, target: Element | null, y = 32) =>
  target?.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: 40, clientY: y }));
const clickAt = (target: Element | null, y?: number) => {
  at("pointerdown", target, y);
  at("click", target, y);
};

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    }
  );
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 0, 100, 100)
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("a click on the resume", () => {
  const resume = (onOpen?: (part: Part) => void) =>
    mount(() => {
      const drawn = drawing();
      return (
        <Resume
          drawing={drawn}
          label="Resume"
          marks={() => (
            <div class="marks">
              <button type="button">A change</button>
            </div>
          )}
          onOpen={onOpen}
        />
      );
    }).container;

  it("opens the entry there, but leaves a mark over it to the mark", () => {
    const opened: Part[] = [];
    const page = resume((part) => opened.push(part));
    clickAt(page.querySelector(".marks button"));
    expect(opened).toEqual([]);
    clickAt(page.querySelector(".sheet__canvas"));
    expect(opened).toMatchObject([{ section: "work", item: "a" }]);
  });

  it("opens nothing on bare paper, or after a drag", () => {
    const opened: Part[] = [];
    const sheet = resume((part) => opened.push(part)).querySelector(".sheet__canvas");
    clickAt(sheet, 90);
    at("pointerdown", sheet, 60);
    at("click", sheet, 32);
    expect(opened).toEqual([]);
  });

  it("is only for marks where there is nothing to edit", () => {
    const page = resume();
    at("pointermove", page.querySelector(".sheet__canvas"));
    expect(page.querySelector(".sheet__tint")).toBeNull();
  });
});
