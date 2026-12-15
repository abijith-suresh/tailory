import { EventEmitter } from "node:events";
import { createServer, request } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AGENT_KEY_HEADER } from "./agent-cli";
import {
  createTailoryServer,
  refuseWhileStopping,
  STOP_PATH,
  trackRequests,
  watchIdle,
} from "./lifecycle";
import { resetRuntime, setAgentKey } from "./runtime";

// Stopping never cuts off a request under way, and a background Tailory stops itself once
// nothing has used it for a while.

const MINUTE = 60_000;

/** A fake server: each call starts a request and returns the function that answers it. */
const fakeServer = () => {
  const server = new EventEmitter();
  const start = () => {
    const res = new EventEmitter();
    server.emit("request", {}, res);
    return () => res.emit("close");
  };
  return { server, start };
};

describe("watchIdle", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("stops once nothing has used the server for the idle time", () => {
    const { server, start } = fakeServer();
    const onIdle = vi.fn();
    watchIdle(trackRequests(server as never), 30 * MINUTE, onIdle);

    vi.advanceTimersByTime(29 * MINUTE);
    start()();
    vi.advanceTimersByTime(29 * MINUTE);
    expect(onIdle).not.toHaveBeenCalled();

    vi.advanceTimersByTime(2 * MINUTE);
    expect(onIdle).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(60 * MINUTE);
    expect(onIdle).toHaveBeenCalledTimes(1);
  });

  it("waits for a request still being answered", () => {
    const { server, start } = fakeServer();
    const onIdle = vi.fn();
    watchIdle(trackRequests(server as never), 30 * MINUTE, onIdle);

    const finish = start();
    vi.advanceTimersByTime(90 * MINUTE);
    expect(onIdle).not.toHaveBeenCalled();

    finish();
    vi.advanceTimersByTime(31 * MINUTE);
    expect(onIdle).toHaveBeenCalledTimes(1);
  });

  it("stops watching when asked", () => {
    const { server } = fakeServer();
    const onIdle = vi.fn();
    const stop = watchIdle(trackRequests(server as never), 30 * MINUTE, onIdle);
    stop();
    vi.advanceTimersByTime(60 * MINUTE);
    expect(onIdle).not.toHaveBeenCalled();
  });
});

describe("stopping", () => {
  it("finishes a request under way before closing storage, and refuses new ones", async () => {
    // A real server whose one request (a save, say) waits until the test lets it answer.
    let answer: () => void = () => {};
    const server = createServer((req, res) => {
      if (requests.stopping()) return refuseWhileStopping(res);
      answer = () => res.end("saved");
      req.resume();
    });
    const requests = trackRequests(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    const send = () =>
      new Promise<{ status?: number; body: string }>((resolve, reject) => {
        const req = request({ port, host: "127.0.0.1", method: "POST", agent: false }, (res) => {
          let body = "";
          res.on("data", (chunk) => {
            body += chunk;
          });
          res.on("end", () => resolve({ status: res.statusCode, body }));
        });
        req.on("error", reject);
        req.end("{}");
      });

    const save = send();
    await vi.waitFor(() => expect(requests.active()).toBe(1));

    const closed = vi.fn(async () => {});
    const stopped = requests.stop(closed);
    expect(requests.stop(closed)).toBe(stopped);

    // Storage stays open while the save is under way, and new work is turned away.
    const late = await send();
    expect(late.status).toBe(503);
    expect(late.body).toContain("stopping");
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(closed).not.toHaveBeenCalled();

    answer();
    expect(await save).toEqual({ status: 200, body: "saved" });
    await stopped;
    expect(closed).toHaveBeenCalledTimes(1);
    server.close();
  });

  it("closes at once when nothing is under way", async () => {
    const { server } = fakeServer();
    const closed = vi.fn(async () => {});
    await trackRequests(server as never).stop(closed);
    expect(closed).toHaveBeenCalledTimes(1);
  });
});

describe("the Tailory server", () => {
  const KEY = "stop-key-stop-key-stop-key-stop-";
  afterEach(() => resetRuntime());

  /** createTailoryServer as `tailory` runs it, with an app that holds each request until told. */
  const start = async (background = true) => {
    setAgentKey(KEY);
    const held: (() => void)[] = [];
    const stop = vi.fn();
    const { server, requests } = createTailoryServer(
      (req, res) => {
        req.resume();
        held.push(() => res.end("done"));
      },
      () => (background ? stop : undefined)
    );
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    const send = (path: string, headers: Record<string, string> = {}) =>
      new Promise<{ status?: number; body: string }>((resolve, reject) => {
        const req = request(
          { port, host: "127.0.0.1", path, method: "POST", headers, agent: false },
          (res) => {
            let body = "";
            res.on("data", (chunk) => {
              body += chunk;
            });
            res.on("end", () => resolve({ status: res.statusCode, body }));
          }
        );
        req.on("error", reject);
        req.end();
      });
    return { server, requests, held, stop, send };
  };

  it("tells tailory stop exactly how many other requests are under way", async () => {
    const { server, requests, held, stop, send } = await start();
    const asStop = () => send(STOP_PATH, { [AGENT_KEY_HEADER]: KEY });

    const idle = await asStop();
    expect(idle.status).toBe(202);
    expect(JSON.parse(idle.body)).toEqual({ waiting: 0 });
    expect(stop).toHaveBeenCalledTimes(1);

    const save = send("/save");
    await vi.waitFor(() => expect(held).toHaveLength(1));
    expect(requests.active()).toBe(1);
    const busy = await asStop();
    expect(JSON.parse(busy.body)).toEqual({ waiting: 1 });

    held[0]?.();
    expect((await save).body).toBe("done");
    server.close();
  });

  it("answers the stop request only with the key, and not in a terminal", async () => {
    const background = await start();
    expect((await background.send(STOP_PATH)).status).toBe(403);
    expect(background.stop).not.toHaveBeenCalled();
    background.server.close();

    const terminal = await start(false);
    expect((await terminal.send(STOP_PATH, { [AGENT_KEY_HEADER]: KEY })).status).toBe(409);
    terminal.server.close();
  });

  it("refuses a foreign Host ahead of everything, and new work while stopping", async () => {
    const { server, requests, send } = await start();
    expect((await send(STOP_PATH, { host: "evil.example" })).status).toBe(403);
    void requests.stop(async () => {});
    expect((await send("/save")).status).toBe(503);
    server.close();
  });
});
