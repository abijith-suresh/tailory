import type { IncomingMessage, Server, ServerResponse } from "node:http";

// A Tailory started by `tailory ui` runs in the background, so nobody is there to press Ctrl+C.
// It stops itself once nothing has used it for a while. An open Tailory tab checks in every
// minute (src/lib/presence.ts), and agent commands come over HTTP, so either keeps it running. A
// request still being answered, such as a PDF export, holds it too.

/** How long a background Tailory waits with nothing using it before it stops. */
export const IDLE_EXIT_MS = 30 * 60_000;

/**
 * Calls `onIdle` once no request has started or finished for `idleMs` and none is under way.
 * Returns the function that stops watching.
 */
export const watchIdle = (
  server: Pick<Server, "on" | "off">,
  idleMs: number,
  onIdle: () => void,
  now: () => number = Date.now
) => {
  let active = 0;
  let last = now();
  const onRequest = (_req: IncomingMessage, res: ServerResponse) => {
    active++;
    last = now();
    res.once("close", () => {
      active--;
      last = now();
    });
  };
  server.on("request", onRequest);
  const timer = setInterval(
    () => {
      if (active === 0 && now() - last >= idleMs) {
        stop();
        onIdle();
      }
    },
    Math.min(idleMs, 60_000)
  );
  timer.unref();
  const stop = () => {
    clearInterval(timer);
    server.off("request", onRequest);
  };
  return stop;
};
