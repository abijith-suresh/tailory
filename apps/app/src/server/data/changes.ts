import { normalizeApplication, normalizeResume, type ResumeSchema } from "@tailory/core";

import { transaction } from "../db";
import { readApplication, writeApplication } from "./applications";
import { type Actor, type DataContext, DataError, notFound, sameJson } from "./context";
import {
  type ChangeRow,
  type ChangeTarget,
  type ReviewState,
  readChange,
  selectChanges,
  setReview,
} from "./log";
import { currentResume, readProfile, writeProfile } from "./profile";
import { effectsStillShowing, type LineEffects, lineEffects } from "./review";

/** One entry in the change log. */
export type ChangeRecord = {
  id: string;
  target: ChangeTarget;
  actor: Actor;
  summary: string;
  /** The value before the change; null when the change created the target. */
  before: unknown;
  /** The value after the change; null when the change deleted the target. */
  after: unknown;
  /** The change this one undid, if it is an undo. */
  undoes: string | null;
  createdAt: string;
  /** `pending` until the user keeps or undoes an agent's change; the user's own are `kept`. */
  review: ReviewState;
  reviewedAt: string | null;
  /** Who kept or undid it. The user, for their own changes. */
  reviewer: Actor | null;
};

const toActor = (kind: Actor["kind"], client: string | null): Actor =>
  kind === "user" ? { kind } : { kind, client };

const toRecord = (row: ChangeRow): ChangeRecord => ({
  id: row.id,
  target:
    row.targetKind === "profile" ? { kind: "profile" } : { kind: "application", id: row.targetId },
  actor: toActor(row.actorKind, row.actorClient),
  summary: row.summary,
  before: row.before,
  after: row.after,
  undoes: row.undoes,
  createdAt: row.createdAt,
  review: row.review,
  reviewedAt: row.reviewedAt,
  reviewer: row.reviewerKind ? toActor(row.reviewerKind, row.reviewerClient) : null,
});

/**
 * The user's changes, newest first: all of them, or those to one target, or only those in one
 * review state. `limit` caps how many come back (default 100).
 */
export const listChanges = (
  { db }: Pick<DataContext, "db">,
  target?: ChangeTarget,
  { limit = 100, review }: { limit?: number; review?: ReviewState } = {}
): ChangeRecord[] => selectChanges(db, { target, review, limit }).map(toRecord);

const findChange = ({ db }: DataContext, id: string) => {
  const row = readChange(db, id);
  if (!row) throw notFound("Change");
  return row;
};

const conflict = () =>
  new DataError("conflict", "This was changed again since; undo the later changes first");

/**
 * Puts a change's target back to its value before, logs that as a change of its own, and marks
 * the change undone. Refuses with `conflict` when the target has changed since.
 */
const undoRow = (ctx: DataContext, row: ChangeRow): ChangeRow => {
  const summary = `Undid: ${row.summary}`;
  let change: ChangeRow;
  if (row.targetKind === "profile") {
    const current = readProfile(ctx.db)?.resume ?? null;
    if (!sameJson(current, row.after)) throw conflict();
    const restored = row.before ? normalizeResume(row.before as ResumeSchema) : null;
    ({ change } = writeProfile(ctx, current, restored, summary, row.id));
  } else {
    const current = readApplication(ctx.db, row.targetId);
    if (!sameJson(current, row.after)) throw conflict();
    const restored = row.before ? normalizeApplication(row.before, currentResume(ctx.db)) : null;
    ({ change } = writeApplication(ctx, row.targetId, current, restored, summary, row.id));
  }
  setReview(ctx, row.id, "undone");
  return change;
};

/**
 * Undoes change `changeId`: puts its target back to the value it had before, logs that as a
 * change of its own, so an undo can be undone too, and marks the change undone. Refuses with
 * `conflict` when the target has changed since, so an undo never throws away a later edit; undo
 * the later changes first.
 */
export const undoChange = (ctx: DataContext, changeId: string): ChangeRecord =>
  transaction(ctx.db, () => toRecord(undoRow(ctx, findChange(ctx, changeId))));

/**
 * Keeps an agent's change: it stops showing as pending. Keeping a kept change does nothing;
 * keeping an undone one is a `conflict`.
 */
export const keepChange = (ctx: DataContext, changeId: string): ChangeRecord => {
  const row = findChange(ctx, changeId);
  if (row.review === "undone") throw new DataError("conflict", "This change was undone");
  return toRecord(row.review === "kept" ? row : setReview(ctx, row.id, "kept"));
};

/** Keeps every pending change to `target`. Returns how many it kept. */
export const keepAllChanges = (ctx: DataContext, target: ChangeTarget): number =>
  transaction(ctx.db, () => {
    const rows = selectChanges(ctx.db, { target, review: "pending" });
    for (const row of rows) setReview(ctx, row.id, "kept");
    return rows.length;
  });

/**
 * Undoes every pending change to `target`, newest first, all or none: if one can't be undone
 * because something later changed the target, nothing is undone and it throws `conflict`.
 * Returns the undo changes it logged, newest first.
 */
export const undoAllChanges = (ctx: DataContext, target: ChangeTarget): ChangeRecord[] =>
  transaction(ctx.db, () =>
    selectChanges(ctx.db, { target, review: "pending" }).map((row) => toRecord(undoRow(ctx, row)))
  );

/** One of an agent's changes to an application, waiting for the user, as the page shows it. */
export type PendingChange = LineEffects & {
  id: string;
  summary: string;
  /** The agent's client name, when it gave one. */
  client: string | null;
  createdAt: string;
  /** The change created the application; undoing it deletes the application. */
  created: boolean;
};

/**
 * An application's pending agent changes, newest first, with what each still shows on the page:
 * every line it reworded (item id, field, old and new text) and every entry, bullet or contact
 * detail it left out (its id, and the id of the item before it, for a margin mark). Effects the
 * user has since changed again are left out. Throws `not_found` for an application the user
 * doesn't have.
 */
export const listPendingChanges = (
  { db }: Pick<DataContext, "db">,
  applicationId: string
): PendingChange[] => {
  const current = readApplication(db, applicationId);
  if (!current) throw notFound("Application");
  const profile = currentResume(db);
  const target = { kind: "application", id: applicationId } as const;
  return selectChanges(db, { target, review: "pending" }).map((row) => {
    const before = row.before ? normalizeApplication(row.before, profile) : null;
    const after = row.after ? normalizeApplication(row.after, profile) : null;
    const effects =
      before && after
        ? effectsStillShowing(lineEffects(before, after, profile), current, profile)
        : { reworded: [], leftOut: [], putBack: [] };
    return {
      id: row.id,
      summary: row.summary,
      client: row.actorClient,
      createdAt: row.createdAt,
      created: before === null,
      ...effects,
    };
  });
};

/** How many pending agent changes each application has, by id. Ids with none are left out. */
export const countPendingChanges = ({ db }: Pick<DataContext, "db">): Record<string, number> => {
  const rows = db
    .prepare(
      `SELECT targetId, count(*) AS count FROM change
       WHERE targetKind = 'application' AND review = 'pending' GROUP BY targetId`
    )
    .all() as { targetId: string; count: number }[];
  return Object.fromEntries(rows.map(({ targetId, count }) => [targetId, count]));
};

/** An application's pending agent changes, in brief: how many, by whom, and the newest's time. */
export type PendingSummary = {
  count: number;
  /** The agent's client name on the newest pending change, when it gave one. */
  client: string | null;
  /** When the newest pending change was made. */
  latestAt: string;
};

/** Each application's pending agent changes in brief, by id. Ids with none are left out. */
export const summarizePendingChanges = ({
  db,
}: Pick<DataContext, "db">): Record<string, PendingSummary> => {
  const rows = db
    .prepare(
      `SELECT targetId, actorClient AS client, createdAt FROM change
       WHERE targetKind = 'application' AND review = 'pending' ORDER BY seq DESC`
    )
    .all() as { targetId: string; client: string | null; createdAt: string }[];
  const summaries: Record<string, PendingSummary> = {};
  for (const { targetId, client, createdAt } of rows) {
    const summary = summaries[targetId];
    if (summary) summary.count += 1;
    // Newest first, so the first row seen for an application names who and when.
    else summaries[targetId] = { count: 1, client, latestAt: createdAt };
  }
  return summaries;
};
