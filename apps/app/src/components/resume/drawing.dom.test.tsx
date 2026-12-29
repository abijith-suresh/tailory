import { createRoot, flush } from "solid-js";
import { describe, expect, it, vi } from "vitest";

import { settle } from "../../testing/dom";
import { createDrawing } from "./drawing";

vi.mock("../../lib/pdf-pages", () => ({
  drawPdf: async () => [{ number: 1, canvas: {}, width: 1, height: 1, runs: [], look: "" }],
}));

/** A drawing of one print, shown wide enough to draw, and the way to leave it. */
const show = () =>
  createRoot((leave) => {
    const drawing = createDrawing("application:kept", () => ({ pdf: "same" }));
    return { drawing, leave };
  });

describe("createDrawing", () => {
  it("shows the last pages at once, as the picture of no print until it draws them again", async () => {
    const first = show();
    first.drawing.showAt(400);
    flush();
    await settle();
    expect(first.drawing.of()).toEqual({ pdf: "same" });
    first.leave();

    const again = show();
    flush();
    expect(again.drawing.pages()).toHaveLength(1);
    // The same print as before, but nothing on these pages can be found by its words yet.
    expect(again.drawing.of()).toBeNull();

    again.drawing.showAt(400);
    flush();
    await settle();
    expect(again.drawing.of()).toEqual({ pdf: "same" });
    again.leave();
  });
});
