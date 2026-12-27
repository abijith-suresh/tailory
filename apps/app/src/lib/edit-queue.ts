// Saves a page's edits one at a time, in order. No Solid here, so it tests with fake timers.
//
// Tailor saves each edit as it happens (a tick, a reworded bullet, a moved section), each logged as
// its own change. The page shows an edit at once; this sends it in the background. When Tailory
// doesn't answer, or someone else changed the same thing, the queue stops with the edit still at
// its head, so nothing is lost or sent out of order. An edit that is refused can't be saved however
// often it is sent: the rest goes on without it.

import type { SaveOutcome } from "./autosave";

export type EditQueueStatus = "saved" | "saving" | "error" | "conflict";

export type EditQueueOptions<E> = {
  /** Sends one edit; see SaveOutcome. */
  send: (edit: E) => Promise<SaveOutcome>;
  /** An error comes with the reason when an edit was refused. */
  onStatus: (status: EditQueueStatus, refused?: string) => void;
  /** After each edit lands. */
  onSaved?: (edit: E) => void;
};

export type EditQueue<E> = {
  /**
   * Queues an edit. One still waiting with the same key is replaced in its place, so typing in
   * a field sends only its last value. Pushing after a failure tries again from the failed edit.
   */
  push: (key: string, edit: E) => void;
  /** Takes out the edit with this key, waiting or refused. */
  drop: (key: string) => void;
  /** Tries again from the edit the queue stopped at. */
  retry: () => Promise<void>;
  /** Resolves once every queued edit is sent, or the queue stops. */
  flush: () => Promise<void>;
  /** Edits aren't saved, or one is on its way. */
  pending: () => boolean;
  /** Why an edit was refused, once only refused ones are left. */
  refused: () => string | null;
};

export function createEditQueue<E>(options: EditQueueOptions<E>): EditQueue<E> {
  const waiting: { key: string; edit: E }[] = [];
  /** Why each edit that was refused was, by its key. */
  const refused = new Map<string, string>();
  let running: Promise<void> | null = null;
  let stopped = false;

  const run = async () => {
    stopped = false;
    let reason: string | undefined;
    options.onStatus("saving");
    while (waiting.length > 0) {
      const { key, edit } = waiting[0] as { key: string; edit: E };
      let outcome: SaveOutcome | "failed";
      try {
        outcome = await options.send(edit);
      } catch {
        outcome = "failed";
      }
      if (outcome === "failed" || outcome === "conflict") {
        stopped = true;
        options.onStatus(outcome === "failed" ? "error" : "conflict");
        return;
      }
      waiting.shift();
      if (outcome === "saved") options.onSaved?.(edit);
      else if (!waiting.some((item) => item.key === key)) {
        reason = outcome.refused;
        refused.set(key, reason);
      }
    }
    if (reason) options.onStatus("error", reason);
    else if (refused.size === 0) options.onStatus("saved");
  };

  const start = () => {
    running ??= run().finally(() => {
      running = null;
    });
    return running;
  };

  return {
    push(key, edit) {
      refused.delete(key);
      // Only an edit that hasn't left yet can be replaced: the head is on its way while running.
      const from = running && !stopped ? 1 : 0;
      const at = waiting.findIndex((item, index) => index >= from && item.key === key);
      if (at >= 0) waiting[at] = { key, edit };
      else waiting.push({ key, edit });
      void start();
    },
    drop(key) {
      refused.delete(key);
      const at = waiting.findIndex((item) => item.key === key);
      if (at >= 0) waiting.splice(at, 1);
    },
    retry: () => start(),
    async flush() {
      while (running) await running;
      if (waiting.length > 0 && !stopped) await start();
    },
    pending: () => waiting.length > 0 || running !== null || refused.size > 0,
    refused: () => (waiting.length > 0 || running ? null : ([...refused.values()][0] ?? null)),
  };
}
