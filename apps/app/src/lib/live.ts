// Keeps the open page in step with the server. While the tab is visible it checks in every two
// seconds, and at once when it is shown again. The answer says whether anything was written since;
// if so, the page asks for its data again. A hidden tab does nothing, so it doesn't keep the
// server awake either.

import { createSignal, onSettled, untrack } from "solid-js";

import { PRESENCE_PATH } from "../protocol";
import type { CheckIn } from "../server/presence";
import { sameJson } from "./edits";
import { inPlace, keepField, textField } from "./focus";
import { saveAll, unsaved } from "./unsaved";

declare const __TAILORY_BUILD__: string;

const INTERVAL_MS = 2_000;

/** While the server isn't running, the command that starts it. */
export const [stopped, setStopped] = createSignal<string | null>(null);

type Source = {
  /** Asks for the data again. False when it has to be asked again later. */
  reload: () => Promise<boolean>;
  /** Shows what was held back for the field the person was in, once they have left it. */
  release: () => void;
};
/** What the page shows of the server's data. */
const sources = new Set<Source>();

let start = "tailory ui";
/** What the page last caught up with. */
let seen: string | undefined;
/** How many writes this page has made. */
let writes = 0;

/** Something from this page was saved: what was asked for before it is out of date. */
export const wrote = () => {
  writes++;
  seen = undefined;
};

/** Whether an update replaced the server, so that this page is of an older build. */
export const [outdated, setOutdated] = createSignal(false);

/** Whether the person is in the middle of something: the page's data waits until they aren't. */
const isBusy = () =>
  unsaved() ||
  document.querySelector("dialog[open], :popover-open") !== null ||
  (document.hasFocus() && document.querySelector("[data-hold]:focus-within") !== null);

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
    if (isBusy() || textField()) setOutdated(true);
    else window.location.reload();
    return;
  }
  if (isBusy()) return;
  if (now.data === seen) {
    for (const { release } of sources) release();
    return;
  }
  const done = await Promise.all([...sources].map(({ reload }) => reload().catch(() => false)));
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
 * What the server answers to `ask` for `key`, kept up to date while the component is there, except
 * for the text field the person is in. Also returns a function that asks again at once, for after
 * a write from this page.
 */
export const live = <K, T>(key: () => K, ask: (key: K) => Promise<T>) => {
  const [value, setValue] = createSignal(() => ask(key()));
  let latest = 0;
  /** The answer that the field the person is in keeps from showing as it is. */
  let held: { key: K; answer: T } | null = null;
  /** How many answers this page has asked for after its own writes. */
  let asking = 0;

  const show = (answer: T) => {
    const next = keepField(answer);
    held = next === answer ? null : { key: untrack(key), answer };
    if (next === undefined && held) return;
    if (!sameJson(untrack(value), next)) inPlace(() => setValue(() => next as T));
  };

  const load = async (waits: boolean): Promise<boolean> => {
    const run = ++latest;
    const asked = untrack(key);
    const before = writes;
    const next = await ask(asked);
    if (run !== latest || asked !== untrack(key)) return false;
    if (before !== writes) return load(waits);
    if (waits && isBusy()) return false;
    show(next);
    return true;
  };

  onSettled(() => {
    const source: Source = {
      // An answer to a check would come after the page's own and wait, and neither would show.
      reload: async () => asking === 0 && load(true),
      release: () => {
        if (held && held.key === untrack(key)) show(held.answer);
      },
    };
    sources.add(source);
    return () => {
      sources.delete(source);
    };
  });

  const askAgain = () => {
    asking++;
    return load(false).finally(() => {
      asking--;
    });
  };

  return [value, askAgain] as const;
};
