/** How many of the texts added since the last answer are kept. */
const KEPT = 5;

/**
 * The versions of each text that a save may write over: the one the server had when the page last
 * heard, and those added since. Any other is someone else's; see server/conflicts.ts.
 */
export const createSeen = () => {
  const saved = new Map<string, string>();
  const added = new Map<string, string[]>();
  return {
    /** The versions of the text `key`, which the page was loaded with as `loaded`. */
    of: (key: string, loaded: string) => [saved.get(key) ?? loaded, ...(added.get(key) ?? [])],
    /** The person was shown `text`, or it was sent: it may be saved even when no answer comes. */
    add(key: string, text: string) {
      added.set(key, [...(added.get(key) ?? []), text].slice(-KEPT));
    },
    /** The server said it has `text`. */
    settle(key: string, text: string) {
      saved.set(key, text);
      added.delete(key);
    },
    /** The page was loaded anew. */
    clear() {
      saved.clear();
      added.clear();
    },
  };
};
