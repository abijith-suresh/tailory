import { PRESENCE_PATH } from "../protocol";

const INTERVAL_MS = 60_000;

/**
 * Keeps the server awake while this tab is visible: it checks in every minute, and as soon as the
 * tab is shown again. A hidden tab doesn't. Returns the function that stops it.
 */
export const keepPresence = (): (() => void) => {
  const checkIn = () => {
    if (!document.hidden) fetch(PRESENCE_PATH, { method: "POST" }).catch(() => {});
  };
  const timer = setInterval(checkIn, INTERVAL_MS);
  document.addEventListener("visibilitychange", checkIn);
  return () => {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", checkIn);
  };
};
