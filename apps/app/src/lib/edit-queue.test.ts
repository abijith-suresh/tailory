import { describe, expect, it, vi } from "vitest";

import type { SaveOutcome } from "./autosave";
import { createEditQueue } from "./edit-queue";

/** A send whose answers the test gives, one at a time. */
function controlledSend() {
  const calls: {
    edit: string;
    answer: (outcome: SaveOutcome) => void;
    fail: (error: Error) => void;
  }[] = [];
  const send = vi.fn((edit: string) => {
    const { promise, resolve, reject } = Promise.withResolvers<SaveOutcome>();
    calls.push({ edit, answer: resolve, fail: reject });
    return promise;
  });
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
    calls[0]?.answer("saved");
    await tick();
    expect(calls.map((call) => call.edit)).toEqual(["first", "second"]);
    calls[1]?.answer("saved");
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
    calls[0]?.answer("saved");
    await tick();
    calls[1]?.answer("saved");
    await queue.flush();
    expect(calls.map((call) => call.edit)).toEqual(["N", "Nor"]);
  });

  it("stops at a failure with the edit kept, and Try again sends it and the rest", async () => {
    const { send, calls } = controlledSend();
    const onStatus = vi.fn();
    const onSaved = vi.fn();
    const queue = createEditQueue({ send, onStatus, onSaved });

    queue.push("a", "keep");
    queue.push("b", "move");
    await tick();
    calls[0]?.fail(new Error("offline"));
    await queue.flush();
    expect(onStatus).toHaveBeenLastCalledWith("error");
    expect(send).toHaveBeenCalledTimes(1);
    expect(queue.pending()).toBe(true);

    const retried = queue.retry();
    await tick();
    calls[1]?.answer("saved");
    await tick();
    calls[2]?.answer("saved");
    await retried;
    expect(calls.map((call) => call.edit)).toEqual(["keep", "keep", "move"]);
    expect(onSaved.mock.calls.map(([edit]) => edit)).toEqual(["keep", "move"]);
    expect(onStatus).toHaveBeenLastCalledWith("saved");
  });

  it("goes on without an edit that is refused, which stays unsaved until it is typed again", async () => {
    const { send, calls } = controlledSend();
    const onStatus = vi.fn();
    const queue = createEditQueue({ send, onStatus });

    queue.push("line", "gone");
    queue.push("role", "Lead");
    await tick();
    calls[0]?.answer({ refused: "No such line" });
    await tick();
    expect(queue.refused()).toBeNull();
    calls[1]?.answer("saved");
    await queue.flush();
    expect(onStatus).toHaveBeenLastCalledWith("error", "No such line");
    expect(queue.pending()).toBe(true);
    expect(queue.refused()).toBe("No such line");

    queue.push("line", "there");
    await tick();
    calls[2]?.answer("saved");
    await queue.flush();
    expect(onStatus).toHaveBeenLastCalledWith("saved");
    expect(queue.pending()).toBe(false);
  });

  it("stops at a conflict until the edit is sent again or dropped", async () => {
    const { send, calls } = controlledSend();
    const onStatus = vi.fn();
    const queue = createEditQueue({ send, onStatus });

    queue.push("role", "Lead");
    queue.push("company", "Acme");
    await tick();
    calls[0]?.answer("conflict");
    await queue.flush();
    expect(onStatus).toHaveBeenLastCalledWith("conflict");
    expect(send).toHaveBeenCalledTimes(1);

    queue.drop("role");
    void queue.retry();
    await tick();
    calls[1]?.answer("saved");
    await queue.flush();
    expect(calls.map((call) => call.edit)).toEqual(["Lead", "Acme"]);
    expect(queue.pending()).toBe(false);
  });
});
