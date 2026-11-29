// Saves a page's edits one at a time, in order. No Solid here, so it tests with fake timers.
//
// Tailor saves each edit as it happens (a tick, a reworded line, a moved section), each logged as
// its own change. The page shows an edit at once; this sends it in the background. A failure
// stops the queue with the edit still at its head, so nothing is lost or sent out of order, and
// the page says so with Retry.

/** What one send came to: done, or what went wrong in words. */
export type SendResult = { ok: true } | { ok: false; error: string };

export type EditQueueStatus = "saved" | "saving" | "error";

export type EditQueueOptions<E> = {
  send: (edit: E) => Promise<SendResult>;
  onStatus: (status: EditQueueStatus, error?: string) => void;
  /** After each edit lands. */
  onSaved?: (edit: E) => void;
};

export type EditQueue<E> = {
  /**
   * Queues an edit. One still waiting with the same key is replaced in its place, so typing in
   * a field sends only its last value. Pushing after a failure tries again from the failed edit.
   */
  push: (key: string, edit: E) => void;
  /** Tries again from the edit that failed. */
  retry: () => Promise<void>;
  /** Resolves once every queued edit is saved, or one fails. */
  flush: () => Promise<void>;
  /** Edits are waiting or one is on its way. */
  pending: () => boolean;
  /** Drops everything waiting, as when leaving the page after a failure. */
  clear: () => void;
};

export function createEditQueue<E>(options: EditQueueOptions<E>): EditQueue<E> {
  const waiting: { key: string; edit: E }[] = [];
  let running: Promise<void> | null = null;
  let failed = false;

  const run = async () => {
    failed = false;
    options.onStatus("saving");
    while (waiting.length > 0) {
      const head = waiting[0] as { key: string; edit: E };
      let result: SendResult;
      try {
        result = await options.send(head.edit);
      } catch {
        result = { ok: false, error: "Couldn't reach Tailory. Check your connection." };
      }
      if (!result.ok) {
        failed = true;
        options.onStatus("error", result.error);
        return;
      }
      // The head may have been replaced while it was on its way; it went, so it goes.
      if (waiting[0] === head) waiting.shift();
      options.onSaved?.(head.edit);
    }
    options.onStatus("saved");
  };

  const start = () => {
    running ??= run().finally(() => {
      running = null;
    });
    return running;
  };

  return {
    push(key, edit) {
      // Only an edit that hasn't left yet can be replaced: the head is on its way while running.
      const from = running && !failed ? 1 : 0;
      const at = waiting.findIndex((item, index) => index >= from && item.key === key);
      if (at >= 0) waiting[at] = { key, edit };
      else waiting.push({ key, edit });
      void start();
    },
    retry: () => start(),
    async flush() {
      while (running) await running;
      if (waiting.length > 0 && !failed) await start();
    },
    pending: () => waiting.length > 0 || running !== null,
    clear() {
      waiting.length = 0;
    },
  };
}
