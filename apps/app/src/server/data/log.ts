import { randomUUID } from "node:crypto";

import { sameJson, type Tree } from "../../lib/edits";
import type { Db } from "../db";
import type { Actor, DataContext } from "./context";
import type { Version } from "./store";

// The change log: one row per write, with what it was made to as it was before, so the write can be
// taken back. What a write left is what the next one to the same target found.

/** What a change was made to: the profile, or one application. */
export type ChangeTarget = { kind: "profile" } | { kind: "application"; id: string };

export type ChangeRow = {
  id: string;
  target: ChangeTarget;
  actor: Actor;
  summary: string;
  createdAt: string;
};

/**
 * How many changes the log keeps. Only an Undo still on screen needs one, so the latest few do; the
 * log would otherwise grow by a whole document with every save.
 */
export const KEPT = 30;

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
  createdAt: string;
  before: string | null;
};

const toRow = (stored: unknown): ChangeRow => {
  const { id, targetKind, targetId, actorKind, actorClient, summary, createdAt } =
    stored as StoredRow;
  return {
    id,
    target: targetKind === "profile" ? { kind: "profile" } : { kind: "application", id: targetId },
    actor: actorKind === "user" ? { kind: "user" } : { kind: "agent", client: actorClient },
    summary,
    createdAt,
  };
};

const targetId = (target: ChangeTarget) => (target.kind === "profile" ? "profile" : target.id);

/** The latest changes, newest first: all, or those to one target. */
export const listChanges = (
  { db }: Pick<DataContext, "db">,
  target?: ChangeTarget,
  { limit = KEPT }: { limit?: number } = {}
): ChangeRow[] => {
  const where = target ? "WHERE targetKind = ? AND targetId = ?" : "";
  const values = target ? [target.kind, targetId(target)] : [];
  return db
    .prepare(`SELECT * FROM change ${where} ORDER BY seq DESC LIMIT ?`)
    .all(...values, limit)
    .map(toRow);
};

const parse = (row: unknown): Version | null => {
  const { before } = row as Pick<StoredRow, "before">;
  return before === null ? null : JSON.parse(before);
};

/**
 * Change `id` with its target before and after it, or null when the log doesn't have it (any more).
 * `now` reads what a target is. `before` is null for a write that created the target, and `after`
 * for one that deleted it.
 */
export const readChange = (
  db: Db,
  id: string,
  now: (target: ChangeTarget) => Version | null
): (ChangeRow & { before: Version | null; after: Version | null }) | null => {
  const row = db.prepare("SELECT * FROM change WHERE id = ?").get(id) as StoredRow | undefined;
  if (!row) return null;
  const next = db
    .prepare(
      "SELECT before FROM change WHERE targetKind = ? AND targetId = ? AND seq > ? ORDER BY seq LIMIT 1"
    )
    .get(row.targetKind, row.targetId, row.seq);
  const change = toRow(row);
  return { ...change, before: parse(row), after: next ? parse(next) : now(change.target) };
};

/** A change as the log holds it, with what it was made to as it was before. */
export type LoggedChange = ChangeRow & { before: Version | null };

/** The whole log, oldest first. */
export const readLog = (db: Db): LoggedChange[] =>
  db
    .prepare("SELECT * FROM change ORDER BY seq")
    .all()
    .map((row) => ({ ...toRow(row), before: parse(row) }));

/** Where a text is stored: what `read` finds in the document a target is. */
export type Source = { target: ChangeTarget; read: (document: Tree) => unknown };

/** Who last wrote what is at any of `sources`. Null when that is longer ago than the log goes. */
export const lastWriterIn = (
  db: Db,
  sources: readonly Source[],
  now: (target: ChangeTarget) => Version | null
): Actor | null => {
  const read = (source: Source, version: Version | null) => version && source.read(version.current);
  const found = sources.map((source) => ({ source, value: read(source, now(source.target)) }));
  for (const { target, actor, before } of readLog(db).toReversed()) {
    for (const { source, value } of found) {
      if (sameJson(source.target, target) && !sameJson(read(source, before), value)) return actor;
    }
  }
  return null;
};

/** Adds a change as given, after the ones there. */
export const appendChange = (
  db: Db,
  { id, target, actor, summary, createdAt, before }: LoggedChange
) =>
  db
    .prepare(
      `INSERT INTO change (id, targetKind, targetId, actorKind, actorClient, summary, createdAt, before)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      id,
      target.kind,
      targetId(target),
      actor.kind,
      actor.kind === "agent" ? actor.client : null,
      summary,
      createdAt,
      before && JSON.stringify(before)
    );

/** Logs one write, inside the caller's transaction. Returns the change's id. */
export const recordChange = (
  { db, actor }: DataContext,
  target: ChangeTarget,
  summary: string,
  before: Version | null,
  now: string
): string => {
  const id = randomUUID();
  const { lastInsertRowid } = appendChange(db, {
    id,
    target,
    actor,
    summary,
    createdAt: now,
    before,
  });
  db.prepare("DELETE FROM change WHERE seq <= ?").run(Number(lastInsertRowid) - KEPT);
  return id;
};
