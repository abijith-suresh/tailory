// Keeps the open page in step with the server. While the tab is visible it checks in every two
// seconds, and at once when it is shown again. The answer says whether anything was written since;
// if so, the page asks for its data again. A hidden tab does nothing, so it doesn't keep the
// server awake either.

import { createSignal, onSettled, untrack } from "solid-js";

import { PRESENCE_PATH } from "../protocol";
import type { CheckIn } from "../server/presence";
import { sameJson } from "./edits";
import { inPlace, takesTextAway } from "./focus";
import { saveAll, unsaved } from "./unsaved";

declare const __TAILORY_BUILD__: string;

const INTERVAL_MS = 2_000;

/** While the server isn't running, the command that starts it. */
export const [stopped, setStopped] = createSignal<string | null>(null);

/** Asks for the page's data again. False when it has to be asked again later. */
const reloads = new Set<() => Promise<boolean>>();

let start = "tailory ui";
/** What the page last caught up with. */
let seen: string | undefined;
let updated = false;

/** Whether an update replaced the server, so that this page is of an older build. */
export const isOutdated = () => updated;

/** Whether the person is in the middle of something: the page's data waits until they aren't. */
const isBusy = () => unsaved() || document.querySelector("dialog[open], :popover-open") !== null;

const catchUp = async () => {
  if (document.hidden) return;
  let now: CheckIn;
  try {
    const response = await fetch(PRESENCE_PATH, { method: "POST" });
    if (!response.ok) throw new Error(`Tailory answered ${response.status}`);
    now = await response.json();
  } catch {
    setStopped(start);
    return;
  }
  start = now.start;
  if (untrack(stopped)) {
    setStopped(null);
    await saveAll();
  }
  if (now.build !== __TAILORY_BUILD__) {
    // This page's code may not understand the new server's data. It reloads once nobody is in the
    // middle of something in it, or on the way to the next page; see Shell.
    updated = true;
    const inPage = document.getElementById("main")?.contains(document.activeElement);
    if (!isBusy() && !inPage) window.location.reload();
    return;
  }
  if (now.data === seen || isBusy()) return;
  const done = await Promise.all([...reloads].map((reload) => reload().catch(() => false)));
  if (done.every(Boolean)) seen = now.data;
};

let checking: Promise<void> | undefined;

/** Checks in with the server now. */
export const check = () => {
  checking ??= catchUp().finally(() => {
    checking = undefined;
  });
  return checking;
};

/** Starts checking in. Returns the function that stops it. */
export const keepUp = () => {
  void check();
  const timer = setInterval(() => void check(), INTERVAL_MS);
  const onShown = () => void check();
  document.addEventListener("visibilitychange", onShown);
  return () => {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", onShown);
  };
};

/**
 * What the server answers to `ask` for `key`, kept up to date while the component is there. Also
 * returns a function that asks again at once, for after a write from this page.
 */
export const live = <K, T>(key: () => K, ask: (key: K) => Promise<T>) => {
  const [value, setValue] = createSignal(() => ask(key()));
  let latest = 0;

  const load = async (waits: boolean) => {
    const run = ++latest;
    const asked = untrack(key);
    const next = await ask(asked);
    if (run !== latest || asked !== untrack(key)) return false;
    const now = untrack(value);
    if (waits && (isBusy() || takesTextAway(now, next))) return false;
    if (!sameJson(now, next)) inPlace(() => setValue(() => next));
    return true;
  };

  onSettled(() => {
    const reload = () => load(true);
    reloads.add(reload);
    return () => {
      reloads.delete(reload);
    };
  });

  return [value, () => load(false)] as const;
};
