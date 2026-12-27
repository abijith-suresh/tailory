// What is on the page and not saved yet, whichever part of it holds it. While there is some, the
// page isn't replaced: not by newer data, not by another page, and not by a reload.

type Work = {
  /** Something here isn't saved. */
  pending: () => boolean;
  /** Tries to save it. Settles either way, and says so on the page when it didn't work. */
  save: () => Promise<unknown>;
  /** Why Tailory won't take what is left as it is, when trying again can't help. */
  refused?: () => string | null;
};

const parts = new Set<Work>();

/** Counts `work` in until the function this returns is called. */
export const keepUnsaved = (work: Work) => {
  parts.add(work);
  return () => {
    parts.delete(work);
  };
};

const waiting = () => [...parts].filter((part) => part.pending());

export const unsaved = () => waiting().length > 0;

export const saveAll = () => Promise.all(waiting().map((part) => part.save()));

/** Why nothing that is left can be saved. Null while some of it still might be. */
export const refusal = () => {
  const reasons = waiting().map((part) => part.refused?.() ?? null);
  return reasons.every((reason) => reason !== null) ? (reasons[0] ?? null) : null;
};
