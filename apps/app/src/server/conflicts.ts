// When the page and someone else, an agent or another tab, write the same thing: the page's write
// isn't made, and the person chooses between the two versions.

import { type ChangeTarget, type DataContext, listChanges } from "./data";

/** Something the two changed differently, as text. Null for a side without it. */
export type Clash = { name: string; yours: string | null; theirs: string | null };

export type Conflict<C extends Clash = Clash> = { who: string; clashes: C[] };

/** Carries what clashed in `target` out of the write, which is then not made. */
export class Clashed<C extends Clash = Clash> extends Error {
  readonly target: ChangeTarget;
  readonly clashes: C[];
  constructor(target: ChangeTarget, clashes: C[]) {
    super("The same thing was changed twice");
    this.target = target;
    this.clashes = clashes;
  }
}

export const conflictOf = <C extends Clash>(
  ctx: DataContext,
  { target, clashes }: Clashed<C>
): Conflict<C> => {
  const [latest] = listChanges(ctx, target, { limit: 1 });
  const who =
    latest?.actor.kind === "agent" ? (latest.actor.client ?? "Your agent") : "Another tab";
  return { who, clashes };
};
