import { randomUUID } from "node:crypto";

import type { Db } from "../db";
import type { Actor, DataContext } from "./context";

// The change log: one row per write, with the value before and after it, so a change can be shown
// and undone.

/** What a change was made to: the profile, or one application. */
export type ChangeTarget = { kind: "profile" } | { kind: "application"; id: string };

/**
 * Where a change stands with the person: an agent's change waits as `pending` until they keep or
 * undo it. Their own changes are born `kept`.
 */
export type ReviewState = "pending" | "kept" | "undone";

export type ChangeRow = {
  seq: number;
  id: string;
  targetKind: ChangeTarget["kind"];
  /** The application's id, or "profile" for the profile. */
  targetId: string;
  actorKind: Actor["kind"];
  /** The agent's name, from its environment. */
  actorClient: string | null;
  summary: string;
  /** The change this one undid, if it is an undo. */
  undoes: string | null;
  createdAt: string;
  review: ReviewState;
  /** When the change was kept or undone, and by whom. Set at birth for the person's own. */
  reviewedAt: string | null;
  reviewerKind: Actor["kind"] | null;
  reviewerClient: string | null;
  /** Null when the write created the target. */
  before: unknown;
  /** Null when the write deleted the target. */
  after: unknown;
};

const toRow = (stored: unknown): ChangeRow => {
  const row = stored as ChangeRow & { before: string | null; after: string | null };
  return {
    ...row,
    before: row.before === null ? null : JSON.parse(row.before),
    after: row.after === null ? null : JSON.parse(row.after),
  };
};

const targetId = (target: ChangeTarget) => (target.kind === "profile" ? "profile" : target.id);

const clientOf = (actor: Actor | null) => (actor?.kind === "agent" ? actor.client : null);

/** Changes, newest first: all, or those to one target, in one review state, or the latest few. */
export const selectChanges = (
  db: Db,
  { target, review, limit = -1 }: { target?: ChangeTarget; review?: ReviewState; limit?: number }
): ChangeRow[] => {
  const where = ["TRUE"];
  const values: string[] = [];
  if (target) {
    where.push("targetKind = ? AND targetId = ?");
    values.push(target.kind, targetId(target));
  }
  if (review) {
    where.push("review = ?");
    values.push(review);
  }
  return db
    .prepare(`SELECT * FROM change WHERE ${where.join(" AND ")} ORDER BY seq DESC LIMIT ?`)
    .all(...values, limit)
    .map(toRow);
};

/** Change `id`, or null. */
export const readChange = (db: Db, id: string): ChangeRow | null => {
  const row = db.prepare("SELECT * FROM change WHERE id = ?").get(id);
  return row ? toRow(row) : null;
};

/**
 * Logs one write, inside the caller's transaction. An agent's change waits for the person's
 * review; the person's own is kept as it is made.
 */
export const recordChange = (
  { db, actor }: DataContext,
  target: ChangeTarget,
  change: { summary: string; before: unknown; after: unknown; undoes: string | null },
  now: string
): ChangeRow => {
  const byUser = actor.kind === "user";
  const row = db
    .prepare(
      `INSERT INTO change (id, targetKind, targetId, actorKind, actorClient, summary, undoes,
         createdAt, review, reviewedAt, reviewerKind, before, after)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`
    )
    .get(
      randomUUID(),
      target.kind,
      targetId(target),
      actor.kind,
      clientOf(actor),
      change.summary,
      change.undoes,
      now,
      byUser ? "kept" : "pending",
      byUser ? now : null,
      byUser ? "user" : null,
      change.before === null ? null : JSON.stringify(change.before),
      change.after === null ? null : JSON.stringify(change.after)
    );
  return toRow(row);
};

/** Marks a change kept or undone by the caller, or waiting for review again. */
export const setReview = ({ db, actor }: DataContext, id: string, review: ReviewState) => {
  const reviewer = review === "pending" ? null : actor;
  const row = db
    .prepare(
      `UPDATE change SET review = ?, reviewedAt = ?, reviewerKind = ?, reviewerClient = ?
       WHERE id = ? RETURNING *`
    )
    .get(
      review,
      reviewer ? new Date().toISOString() : null,
      reviewer?.kind ?? null,
      clientOf(reviewer),
      id
    );
  return toRow(row);
};
