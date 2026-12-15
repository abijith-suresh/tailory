import type { IncomingMessage, Server, ServerResponse } from "node:http";

// How a running Tailory stops without cutting off work. It counts the requests under way: a save
// from an open tab, an agent's command, a PDF export. Stopping (Ctrl+C, `tailory stop`, or idle
// exit in the background) answers new requests 503 and closes storage only once every request
// under way has finished.
//
// A Tailory started by `tailory ui` runs in the background, so nobody is there to press Ctrl+C.
// It stops itself once nothing has used it for a while. An open Tailory tab checks in every
// minute (src/lib/presence.ts), and agent commands come over HTTP, so either keeps it running.

/** How long a background Tailory waits with nothing using it before it stops. */
export const IDLE_EXIT_MS = 30 * 60_000;

export type Requests = {
  /** Requests started and not yet answered. */
  active: () => number;
  /** When a request last started or finished. */
  lastActivity: () => number;
  /** True once stopping: new requests get 503. */
  stopping: () => boolean;
  /**
   * Stops taking new work, waits for the requests under way, then runs `close`. Calling it again
   * returns the same promise.
   */
  stop: (close: () => Promise<void>) => Promise<void>;
};

/** Counts `server`'s requests from now on. */
export const trackRequests = (
  server: Pick<Server, "on">,
  now: () => number = Date.now
): Requests => {
  let active = 0;
  let last = now();
  let stopping: Promise<void> | undefined;
  let settled: (() => void) | undefined;
  server.on("request", (_req: IncomingMessage, res: ServerResponse) => {
    active++;
    last = now();
    res.once("close", () => {
      active--;
      last = now();
      if (active === 0) settled?.();
    });
  });
  return {
    active: () => active,
    lastActivity: () => last,
    stopping: () => stopping !== undefined,
    stop(close) {
      stopping ??= (async () => {
        if (active > 0) await new Promise<void>((resolve) => (settled = resolve));
        await close();
      })();
      return stopping;
    },
  };
};

/** Answers a request that arrives while Tailory is stopping. */
export const refuseWhileStopping = (res: ServerResponse) => {
  res.writeHead(503, {
    "content-type": "application/json",
    connection: "close",
    // Lets `tailory ui` tell this Tailory stopping from something else on the port.
    "x-tailory-pid": String(process.pid),
  });
  res.end(`${JSON.stringify({ error: "Tailory is stopping. Start it again, then retry." })}\n`);
};

/**
 * Calls `onIdle` once no request has started or finished for `idleMs` and none is under way.
 * Returns the function that stops watching.
 */
export const watchIdle = (
  requests: Pick<Requests, "active" | "lastActivity">,
  idleMs: number,
  onIdle: () => void,
  now: () => number = Date.now
) => {
  const timer = setInterval(
    () => {
      if (requests.active() === 0 && now() - requests.lastActivity() >= idleMs) {
        clearInterval(timer);
        onIdle();
      }
    },
    Math.min(idleMs, 60_000)
  );
  timer.unref();
  return () => clearInterval(timer);
};
