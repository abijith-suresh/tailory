import { describe, expect, it, vi } from "vitest";

import { createEditQueue, type SendResult } from "./edit-queue";

/** A send whose answers the test gives, one at a time. */
function controlledSend() {
  const calls: { edit: string; answer: (result: SendResult) => void }[] = [];
  const send = vi.fn(
    (edit: string) =>
      new Promise<SendResult>((resolve) => {
        calls.push({ edit, answer: resolve });
      })
  );
  return { send, calls };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("createEditQueue", () => {
  it("sends edits one at a time, in order", async () => {
    const { send, calls } = controlledSend();
    const statuses: string[] = [];
    const queue = createEditQueue({ send, onStatus: (status) => statuses.push(status) });

    queue.push("a", "first");
    queue.push("b", "second");
    await tick();
    expect(send).toHaveBeenCalledTimes(1);
    calls[0]?.answer({ ok: true });
    await tick();
    expect(calls.map((call) => call.edit)).toEqual(["first", "second"]);
    calls[1]?.answer({ ok: true });
    await queue.flush();
    expect(queue.pending()).toBe(false);
    expect(statuses).toEqual(["saving", "saved"]);
  });

  it("replaces a waiting edit with the same key, but not the one on its way", async () => {
    const { send, calls } = controlledSend();
    const queue = createEditQueue({ send, onStatus: () => {} });

    queue.push("company", "N");
    queue.push("company", "No");
    queue.push("company", "Nor");
    await tick();
    calls[0]?.answer({ ok: true });
    await tick();
    calls[1]?.answer({ ok: true });
    await queue.flush();
    expect(calls.map((call) => call.edit)).toEqual(["N", "Nor"]);
  });

  it("stops at a failure with the edit kept, and Retry sends it and the rest", async () => {
    const { send, calls } = controlledSend();
    const onStatus = vi.fn();
    const onSaved = vi.fn();
    const queue = createEditQueue({ send, onStatus, onSaved });

    queue.push("a", "keep");
    queue.push("b", "move");
    await tick();
    calls[0]?.answer({ ok: false, error: "Tailory didn't answer." });
    await queue.flush();
    expect(onStatus).toHaveBeenLastCalledWith("error", "Tailory didn't answer.");
    expect(send).toHaveBeenCalledTimes(1);
    expect(queue.pending()).toBe(true);

    const retried = queue.retry();
    await tick();
    calls[1]?.answer({ ok: true });
    await tick();
    calls[2]?.answer({ ok: true });
    await retried;
    expect(calls.map((call) => call.edit)).toEqual(["keep", "keep", "move"]);
    expect(onSaved.mock.calls.map(([edit]) => edit)).toEqual(["keep", "move"]);
    expect(onStatus).toHaveBeenLastCalledWith("saved");
  });

  it("treats a send that throws as a failure", async () => {
    const onStatus = vi.fn();
    const queue = createEditQueue<string>({
      send: () => Promise.reject(new Error("offline")),
      onStatus,
    });
    queue.push("a", "x");
    await queue.flush();
    expect(onStatus).toHaveBeenLastCalledWith("error", expect.stringContaining("connection"));
  });
});
