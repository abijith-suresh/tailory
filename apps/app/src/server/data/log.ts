import { randomUUID } from "node:crypto";

import type { Db } from "../db";
import type { Actor, DataContext } from "./context";
import type { Tree } from "./edits";
import type { Version } from "./store";

// The change log: one row per write, with the document before and after it and what the person had
// accepted of it, so any write, a review included, can be taken back.

/** What a change was made to: the profile, or one application. */
export type ChangeTarget = { kind: "profile" } | { kind: "application"; id: string };

export type ChangeRow = {
  seq: number;
  id: string;
  target: ChangeTarget;
  actor: Actor;
  summary: string;
  /** The change this one undid, if it is an undo. */
  undoes: string | null;
  createdAt: string;
  /** Null when the write created the target. */
  before: Version | null;
  /** Null when the write deleted the target. */
  after: Version | null;
};

type StoredRow = {
  seq: number;
  id: string;
  targetKind: ChangeTarget["kind"];
  /** The application's id, or "profile" for the profile. */
  targetId: string;
  actorKind: Actor["kind"];
  /** The agent's name, from its environment. */
  actorClient: string | null;
  summary: string;
  undoes: string | null;
  createdAt: string;
  before: string | null;
  after: string | null;
  acceptedBefore: string | null;
  acceptedAfter: string | null;
};

const parse = (value: string | null): Tree | null => (value === null ? null : JSON.parse(value));

const toVersion = (current: string | null, accepted: string | null): Version | null =>
  current === null ? null : { current: JSON.parse(current), accepted: parse(accepted) };

const toRow = (stored: unknown): ChangeRow => {
  const row = stored as StoredRow;
  return {
    seq: row.seq,
    id: row.id,
    target:
      row.targetKind === "profile"
        ? { kind: "profile" }
        : { kind: "application", id: row.targetId },
    actor: row.actorKind === "user" ? { kind: "user" } : { kind: "agent", client: row.actorClient },
    summary: row.summary,
    undoes: row.undoes,
    createdAt: row.createdAt,
    before: toVersion(row.before, row.acceptedBefore),
    after: toVersion(row.after, row.acceptedAfter),
  };
};

const targetId = (target: ChangeTarget) => (target.kind === "profile" ? "profile" : target.id);

/** The changes to one target, newest first, read as they are asked for. */
export function* readChanges(db: Db, target: ChangeTarget): Generator<ChangeRow> {
  const rows = db
    .prepare("SELECT * FROM change WHERE targetKind = ? AND targetId = ? ORDER BY seq DESC")
    .iterate(target.kind, targetId(target));
  for (const row of rows) yield toRow(row);
}

/** The latest changes, newest first: all, or those to one target. */
export const listChanges = (
  { db }: Pick<DataContext, "db">,
  target?: ChangeTarget,
  { limit = 100 }: { limit?: number } = {}
): ChangeRow[] => {
  const where = target ? "WHERE targetKind = ? AND targetId = ?" : "";
  const values = target ? [target.kind, targetId(target)] : [];
  return db
    .prepare(`SELECT * FROM change ${where} ORDER BY seq DESC LIMIT ?`)
    .all(...values, limit)
    .map(toRow);
};

/** Change `id`, or null. */
export const readChange = (db: Db, id: string): ChangeRow | null => {
  const row = db.prepare("SELECT * FROM change WHERE id = ?").get(id);
  return row ? toRow(row) : null;
};

/** Logs one write, inside the caller's transaction. */
export const recordChange = (
  { db, actor }: DataContext,
  target: ChangeTarget,
  change: Pick<ChangeRow, "summary" | "before" | "after" | "undoes">,
  now: string
): ChangeRow => {
  const json = (value: Tree | null | undefined) => (value ? JSON.stringify(value) : null);
  const row = db
    .prepare(
      `INSERT INTO change (id, targetKind, targetId, actorKind, actorClient, summary, undoes,
         createdAt, before, after, acceptedBefore, acceptedAfter)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`
    )
    .get(
      randomUUID(),
      target.kind,
      targetId(target),
      actor.kind,
      actor.kind === "agent" ? actor.client : null,
      change.summary,
      change.undoes,
      now,
      json(change.before?.current),
      json(change.after?.current),
      json(change.before?.accepted),
      json(change.after?.accepted)
    );
  return toRow(row);
};
