import { afterEach, expect, it, vi } from "vitest";

import { keepUp } from "./live";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("checks in while the tab is visible, not while it is hidden, and at once when it is back", async () => {
  vi.useFakeTimers();
  // The build vitest.config.ts gives this code.
  const answer = { build: "test", data: "1", start: "tailory ui" };
  const checkIn = vi.fn(async () => Response.json(answer));
  vi.stubGlobal("fetch", checkIn);
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  const show = (visible: boolean) => {
    hidden.mockReturnValue(!visible);
    document.dispatchEvent(new Event("visibilitychange"));
  };
  const stop = keepUp();

  await vi.advanceTimersByTimeAsync(4_000);
  expect(checkIn).toHaveBeenCalledTimes(3);
  show(false);
  await vi.advanceTimersByTimeAsync(60 * 60_000);
  expect(checkIn).toHaveBeenCalledTimes(3);
  show(true);
  expect(checkIn).toHaveBeenCalledTimes(4);

  stop();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(checkIn).toHaveBeenCalledTimes(4);
});
