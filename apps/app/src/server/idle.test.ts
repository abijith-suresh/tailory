import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { watchIdle } from "./idle";

// A background Tailory stops itself once nothing has used it for a while.

const MINUTE = 60_000;

describe("watchIdle", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const request = (server: EventEmitter) => {
    const res = new EventEmitter();
    server.emit("request", {}, res);
    return () => res.emit("close");
  };

  it("stops once nothing has used the server for the idle time", () => {
    const server = new EventEmitter();
    const onIdle = vi.fn();
    watchIdle(server as never, 30 * MINUTE, onIdle);

    vi.advanceTimersByTime(29 * MINUTE);
    request(server)();
    vi.advanceTimersByTime(29 * MINUTE);
    expect(onIdle).not.toHaveBeenCalled();

    vi.advanceTimersByTime(2 * MINUTE);
    expect(onIdle).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(60 * MINUTE);
    expect(onIdle).toHaveBeenCalledTimes(1);
    expect(server.listenerCount("request")).toBe(0);
  });

  it("waits for a request still being answered", () => {
    const server = new EventEmitter();
    const onIdle = vi.fn();
    watchIdle(server as never, 30 * MINUTE, onIdle);

    const finish = request(server);
    vi.advanceTimersByTime(90 * MINUTE);
    expect(onIdle).not.toHaveBeenCalled();

    finish();
    vi.advanceTimersByTime(31 * MINUTE);
    expect(onIdle).toHaveBeenCalledTimes(1);
  });

  it("stops watching when asked", () => {
    const server = new EventEmitter();
    const onIdle = vi.fn();
    const stop = watchIdle(server as never, 30 * MINUTE, onIdle);
    stop();
    vi.advanceTimersByTime(60 * MINUTE);
    expect(onIdle).not.toHaveBeenCalled();
  });
});
