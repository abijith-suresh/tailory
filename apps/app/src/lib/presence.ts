// An open Tailory tab checks in with the server every minute, so a Tailory started by
// `tailory ui` keeps running while you use it (src/server/idle.ts). The server answers 204.

export const PRESENCE_PATH = "/presence";
export const PRESENCE_INTERVAL_MS = 60_000;

/** Checks in every minute until the returned function is called. */
export const keepPresence = (): (() => void) => {
  const timer = setInterval(() => {
    fetch(PRESENCE_PATH, { method: "POST" }).catch(() => {});
  }, PRESENCE_INTERVAL_MS);
  return () => clearInterval(timer);
};
