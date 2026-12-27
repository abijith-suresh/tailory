import { flush, Loading } from "solid-js";
import { afterEach, expect, it, vi } from "vitest";

import { mount } from "../testing/dom";
import { check, keepUp, live } from "./live";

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

it("shows what the page wrote, also when a check asks too and something is opened meanwhile", async () => {
  vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  vi.stubGlobal("fetch", async () =>
    Response.json({ build: "test", data: "2", start: "tailory ui" })
  );
  let data = "Before";
  let answers = Promise.resolve();
  let askAgain = async () => false;
  let dialog: HTMLDialogElement | undefined;
  mount(() => {
    const [value, again] = live(
      () => "",
      () => answers.then(() => data)
    );
    askAgain = again;
    return (
      <Loading>
        <p>{value()}</p>
        <dialog
          ref={(element) => {
            dialog = element;
          }}
        />
      </Loading>
    );
  });
  const text = () => {
    flush();
    return document.querySelector("p")?.textContent;
  };
  await vi.waitFor(() => expect(text()).toBe("Before"));

  const { promise, resolve } = Promise.withResolvers<void>();
  answers = promise;
  data = "After";
  const own = askAgain();
  const checked = check();
  setTimeout(() => {
    dialog?.showModal();
    resolve();
  }, 20);
  await Promise.all([own, checked]);
  expect(text()).toBe("After");
});
