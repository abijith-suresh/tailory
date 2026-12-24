import { afterEach, expect, it, vi } from "vitest";

import { keepPresence } from "./presence";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("checks in while the tab is visible, not while it is hidden, and at once when it is back", () => {
  vi.useFakeTimers();
  const checkIn = vi.fn(async () => new Response());
  vi.stubGlobal("fetch", checkIn);
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  const show = (visible: boolean) => {
    hidden.mockReturnValue(!visible);
    document.dispatchEvent(new Event("visibilitychange"));
  };
  const stop = keepPresence();

  vi.advanceTimersByTime(2 * 60_000);
  expect(checkIn).toHaveBeenCalledTimes(2);
  show(false);
  vi.advanceTimersByTime(60 * 60_000);
  expect(checkIn).toHaveBeenCalledTimes(2);
  show(true);
  expect(checkIn).toHaveBeenCalledTimes(3);

  stop();
  vi.advanceTimersByTime(60 * 60_000);
  expect(checkIn).toHaveBeenCalledTimes(3);
});
