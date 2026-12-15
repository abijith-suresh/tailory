import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";

import { AGENT_KEY_HEADER, sentAgentKey } from "./agent-cli";
import { localRequestRejection, rejectionText } from "./loopback";

// How a running Tailory stops without cutting off work. It counts the requests under way: a save
// from an open tab, an agent's command, a PDF export. Stopping (Ctrl+C, `tailory stop`, or idle
// exit in the background) answers new requests 503 and closes storage only once every request
// under way has finished.
//
// A Tailory started by `tailory ui` runs in the background, so nobody is there to press Ctrl+C.
// It stops itself once nothing has used it for a while. An open Tailory tab checks in every
// minute (src/lib/presence.ts), and agent commands come over HTTP, so either keeps it running.

/** A running Tailory stops when it gets a POST here with its key. */
export const STOP_PATH = "/stop";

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

/**
 * `tailory stop` asks a background Tailory to stop with a POST to STOP_PATH carrying the key
 * from server.json. It says how many other requests are still under way; those finish first.
 * A Tailory started in a terminal refuses: Ctrl+C there stops it.
 */
const answerStop = (
  req: IncomingMessage,
  res: ServerResponse,
  requests: Requests,
  stop: (() => void) | undefined
) => {
  const send = (status: number, body: object) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(`${JSON.stringify(body)}\n`);
  };
  if (req.method !== "POST") return send(405, { error: "Method not allowed" });
  if (!sentAgentKey(req.headers[AGENT_KEY_HEADER] as string | undefined)) {
    return send(403, { error: "Wrong or missing key" });
  }
  if (!stop) {
    return send(409, { error: "This Tailory runs in a terminal. Press Ctrl+C there to stop it." });
  }
  res.once("finish", stop);
  // The count includes this request.
  send(202, { waiting: requests.active() - 1 });
};

/**
 * The HTTP server `tailory` runs: the loopback check ahead of everything (the app's listener
 * serves static files before its middleware runs), 503 while stopping, STOP_PATH, then the app.
 * `stop` gives the function `tailory stop` calls, or undefined in a terminal.
 */
export const createTailoryServer = (
  listener: (req: IncomingMessage, res: ServerResponse) => void,
  stop: () => (() => void) | undefined
) => {
  const server = createServer();
  // Counted before anything answers, so each handler below sees its own request in the count.
  const requests = trackRequests(server);
  server.on("request", (req: IncomingMessage, res: ServerResponse) => {
    const reason = localRequestRejection({ host: req.headers.host, origin: req.headers.origin });
    if (reason) {
      res.writeHead(403, { "content-type": "text/plain; charset=utf-8" });
      res.end(`${rejectionText(reason)}\n`);
      return;
    }
    if (requests.stopping()) return refuseWhileStopping(res);
    if (req.url === STOP_PATH) return answerStop(req, res, requests, stop());
    listener(req, res);
  });
  return { server, requests };
};
