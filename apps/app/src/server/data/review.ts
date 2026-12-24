import { createHash } from "node:crypto";

import { type Db, transaction } from "../db";
import { type DataContext, DataError, notFound, sameJson } from "./context";
import { carry, diff, type Edit, overlaps, type Path, takeBack } from "./edits";
import { type ChangeTarget, readChange, readChanges } from "./log";
import { EXISTS, readVersion, writeVersion } from "./store";

/** An edit an agent made that the person hasn't kept or undone. */
export type WaitingEdit = Edit & {
  /** Changes when the edit does, so a review can tell what the page showed from what is there. */
  version: string;
  /** The names of the agents that made it what it is, oldest first. Null for one without a name. */
  agents: (string | null)[];
  /** When the latest of them did. */
  at: string;
};

const versionOf = ({ before, after }: Edit) =>
  createHash("sha256")
    .update(JSON.stringify([before, after]))
    .digest("base64url")
    .slice(0, 16);

/**
 * What agents changed in `target` that waits for the person. Two agents' edits to one field are
 * one edit, from what the person last accepted to what it is now.
 */
export const listWaiting = (db: Db, target: ChangeTarget): WaitingEdit[] => {
  const version = readVersion(db, target);
  const { accepted, current } = version ?? {};
  if (!accepted || !current) return [];
  const waiting = diff(accepted, current).map(
    (edit): WaitingEdit => ({
      ...edit,
      version: versionOf(edit),
      agents: [],
      at: "",
    })
  );
  // Back through the log, until each edit is what the person had accepted.
  let open = waiting;
  for (const change of readChanges(db, target)) {
    if (open.length === 0) break;
    if (change.actor.kind === "user" || !change.after) continue;
    const { client } = change.actor;
    const { before, after } = change;
    const made = diff(before?.current ?? {}, after.current);
    const earlier = before && diff(accepted, before.current);
    open = open.filter((edit) => {
      if (!made.some((part) => overlaps(part.path, edit.path))) return true;
      if (!edit.agents.includes(client)) edit.agents.unshift(client);
      edit.at ||= change.createdAt;
      return earlier?.some((part) => overlaps(part.path, edit.path)) ?? false;
    });
  }
  return waiting;
};

/** An edit as the page showed it. */
export type ShownEdit = Pick<WaitingEdit, "path" | "version">;

export type Reviewed = {
  /** The logged change, which `undoChange` takes back. Null when nothing was left to review. */
  changeId: string | null;
  /** How many of the shown edits had changed again, so they were left alone. */
  changedSince: number;
  /** Undoing took away the application itself, which an agent had added. */
  removed: boolean;
  /** Where the person has changed an agent's edit themselves; what they wrote stays. */
  yours: Path[];
};

/** The person's own edits to what an agent had changed, since the agents' first waiting change. */
const ownEdits = (db: Db, target: ChangeTarget): Path[] => {
  const own: Path[] = [];
  const kept = new Set<Path>();
  for (const { actor, before, after, undoes } of readChanges(db, target)) {
    if (!before || !after) break;
    const paths = diff(before.current, after.current).map((edit) => edit.path);
    if (actor.kind === "agent") {
      for (const path of own) if (paths.some((made) => overlaps(made, path))) kept.add(path);
      if (!before.accepted) break;
    } else if (!undoes && before.accepted) {
      // Undoing an agent's edit changes the document but not what the person accepted.
      const accepted = diff(before.accepted, after.accepted ?? after.current);
      if (accepted.length > 0) own.push(...paths);
    }
  }
  return [...kept];
};

const review = (
  ctx: DataContext,
  target: ChangeTarget,
  shown: readonly ShownEdit[],
  verdict: "keep" | "undo"
): Reviewed =>
  transaction(ctx.db, () => {
    const before = readVersion(ctx.db, target);
    if (!before) throw notFound("Application");
    const waiting = before.accepted ? diff(before.accepted, before.current) : [];
    const found = waiting.filter((edit) =>
      shown.some((item) => sameJson(item.path, edit.path) && item.version === versionOf(edit))
    );
    const paths = found.map((edit) => edit.path);
    const own = ownEdits(ctx.db, target);
    const missed = shown.filter(({ path }) => !paths.some((other) => sameJson(other, path)));
    const result = {
      changedSince: missed.filter(({ path }) => !own.some((mine) => overlaps(mine, path))).length,
      yours: own.filter((mine) => !paths.some((path) => sameJson(path, mine))),
    };
    if (!before.accepted || paths.length === 0)
      return { changeId: null, removed: false, ...result };

    const { current, accepted } = before;
    const count = `${paths.length} agent ${paths.length === 1 ? "edit" : "edits"}`;
    if (verdict === "keep") {
      const after = { current, accepted: carry([EXISTS, ...paths], current, accepted) };
      const { id } = writeVersion(ctx, target, before, after, `Kept ${count}`);
      return { changeId: id, removed: false, ...result };
    }
    const removed = paths.some((path) => sameJson(path, EXISTS));
    const after = removed ? null : { current: carry(paths, accepted, current), accepted };
    const { id } = writeVersion(ctx, target, before, after, `Undid ${count}`);
    return { changeId: id, removed, ...result };
  });

/** Keeps the agents' edits the page showed. One that has changed since goes on waiting. */
export const keepEdits = (ctx: DataContext, target: ChangeTarget, shown: readonly ShownEdit[]) =>
  review(ctx, target, shown, "keep");

/** Puts back what the person had accepted before the agents' edits the page showed. */
export const undoEdits = (ctx: DataContext, target: ChangeTarget, shown: readonly ShownEdit[]) =>
  review(ctx, target, shown, "undo");

/**
 * Takes back any logged change, a review or another undo included, as a change of its own. What
 * changed again since stays; `conflict` when that is all of it.
 */
export const undoChange = (ctx: DataContext, id: string): ChangeTarget =>
  transaction(ctx.db, () => {
    const change = readChange(ctx.db, id);
    if (!change) throw notFound("Change");
    const { target, before: was, after: became } = change;
    const now = readVersion(ctx.db, target);
    const conflict = () => new DataError("conflict", "It was changed again since");
    const summary = `Undid: ${change.summary}`;

    if (!was || !became) {
      // It created or deleted the application, so there are no fields to go by.
      if (!sameJson(now?.current, became?.current)) throw conflict();
      writeVersion(ctx, target, now, was, summary, id);
      return target;
    }
    if (!now) throw notFound("Application");
    const current = takeBack(was.current, became.current, now.current);
    const accepted = takeBack(
      was.accepted ?? was.current,
      became.accepted ?? became.current,
      now.accepted ?? now.current
    );
    const next = { current, accepted };
    if (sameJson(next, { ...now, accepted: now.accepted ?? now.current })) throw conflict();
    writeVersion(ctx, target, now, next, summary, id);
    return target;
  });
