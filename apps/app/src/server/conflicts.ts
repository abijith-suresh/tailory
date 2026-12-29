// When the page and someone else, an agent or another tab, write the same thing: the page's write
// isn't made, and the person chooses between the two versions.

import { type DataContext, lastWriter, type Source } from "./data";

/**
 * Something the two changed differently, as text. Null for a side without it. A clash over a field
 * of an application's details says which, and what it holds `now`.
 */
export type Clash = {
  name: string;
  yours: string | null;
  theirs: string | null;
  field?: string;
  now?: string;
};

/** `who` wrote the other version. Null when that isn't one, or isn't known any more. */
export type Conflict<C extends Clash = Clash> = { who: string | null; clashes: C[] };

/** Carries what clashed out of the write, which is then not made, and where it is stored. */
export class Clashed<C extends Clash = Clash> extends Error {
  readonly clashes: { clash: C; sources: Source[] }[];
  constructor(clashes: { clash: C; sources: Source[] }[]) {
    super("The same thing was changed twice");
    this.clashes = clashes;
  }
}

export const conflictOf = <C extends Clash>(
  ctx: DataContext,
  { clashes }: Clashed<C>
): Conflict<C> => {
  const names = clashes.map(({ sources }) => {
    const actor = lastWriter(ctx, sources);
    if (actor?.kind === "agent") return actor.client ?? "Your agent";
    return actor && "Another tab";
  });
  const [who = null] = names;
  return {
    who: names.every((name) => name === who) ? who : null,
    clashes: clashes.map(({ clash }) => clash),
  };
};
