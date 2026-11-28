import {
  type Application,
  findRewording,
  indexProfileItems,
  normalizeApplication,
} from "@tailory/core";
import { and, eq, inArray } from "drizzle-orm";

import { schema } from "../db";
import { readApplication, toApplication, writeApplication } from "./applications";
import { type DataContext, DataError, notFound, type Tx } from "./context";
import { currentResume } from "./profile";
import { effectsStillShowing, hasLineEffects, lineEffects, printedText } from "./review";

// Reviewing an agent's change one line at a time. A change can reword several lines and leave
// several items out; the page marks each of them, and Undo on one mark puts back that line only.
// Undoing a whole change refuses once anything later touched the application (a note, a status
// move); undoing a line refuses only when that line itself reads differently since.

/** One line of one change: a rewording (by item and field) or an item it left out. */
export type ChangeLine =
  | { changeId: string; kind: "reword"; itemId: string; field: string }
  | { changeId: string; kind: "leave-out"; id: string };

const quote = (value: string) => {
  const flat = value.replace(/\s+/g, " ").trim();
  return `“${flat.length > 48 ? `${flat.slice(0, 47)}…` : flat}”`;
};

type ChangeRow = typeof schema.change.$inferSelect;

const readChanges = async (tx: Tx, ctx: DataContext, applicationId: string, ids: string[]) => {
  const rows = new Map<string, ChangeRow>();
  for (const id of new Set(ids)) {
    const [row] = await tx
      .select()
      .from(schema.change)
      .where(
        and(
          eq(schema.change.userId, ctx.userId),
          eq(schema.change.id, id),
          eq(schema.change.targetKind, "application"),
          eq(schema.change.targetId, applicationId)
        )
      )
      .for("update");
    if (!row) throw notFound("Change");
    rows.set(id, row);
  }
  return rows;
};

const setReview = (tx: Tx, ctx: DataContext, id: string, review: "pending" | "undone") =>
  tx
    .update(schema.change)
    .set(
      review === "pending"
        ? { review, reviewedAt: null, reviewerKind: null, reviewerClient: null }
        : {
            review,
            reviewedAt: new Date(),
            reviewerKind: ctx.actor.kind,
            reviewerClient: ctx.actor.kind === "agent" ? ctx.actor.client : null,
          }
    )
    .where(and(eq(schema.change.userId, ctx.userId), eq(schema.change.id, id)));

/**
 * Undoes (`undo`) or does again (`redo`) single lines of an application's changes, all or none,
 * as one change of the caller's. Undo puts each line back as it printed before the change and,
 * once nothing of a change shows any more, marks that change undone. Redo puts the change's
 * wording back and marks the change pending again. Refuses with `conflict` when a line reads
 * differently from what the change left (undo) or from what it was before (redo).
 */
export const reviseLines = async (
  ctx: DataContext,
  applicationId: string,
  lines: readonly ChangeLine[],
  direction: "undo" | "redo"
): Promise<{ count: number }> =>
  ctx.db.transaction(async (tx) => {
    const row = await readApplication(tx, ctx.userId, applicationId, true);
    if (!row) throw notFound("Application");
    const before = toApplication(row);
    const profile = await currentResume(tx, ctx.userId);
    const changes = await readChanges(
      tx,
      ctx,
      applicationId,
      lines.map((line) => line.changeId)
    );
    const items = indexProfileItems(profile);

    let next: Application = {
      ...before,
      excluded: [...before.excluded],
      rewordings: [...before.rewordings],
    };
    const said: string[] = [];
    for (const line of lines) {
      const change = changes.get(line.changeId) as ChangeRow;
      if (!change.before || !change.after) throw new DataError("invalid", "Not a line change");
      if (direction === "undo" && change.review === "undone") {
        throw new DataError("conflict", "This change was undone already.");
      }
      const was = normalizeApplication(change.before, profile);
      const now = normalizeApplication(change.after, profile);
      const effects = lineEffects(was, now, profile);
      const to = direction === "undo" ? was : now;

      if (line.kind === "reword") {
        const effect = effects.reworded.find(
          (entry) => entry.itemId === line.itemId && entry.field === line.field
        );
        if (!effect) throw new DataError("invalid", "That change didn't reword this line.");
        const expected = direction === "undo" ? effect.newText : effect.oldText;
        const reads = printedText(next, items, line.itemId, line.field);
        if (reads !== expected) {
          throw new DataError(
            "conflict",
            `This line was changed again since. It now reads ${quote(reads ?? "")}.`
          );
        }
        const restored = findRewording(to, line.itemId, line.field);
        next.rewordings = [
          ...next.rewordings.filter(
            (rewording) => !(rewording.itemId === line.itemId && rewording.field === line.field)
          ),
          ...(restored ? [restored] : []),
        ];
        said.push(
          direction === "undo"
            ? `Went back to ${quote(effect.oldText)}`
            : `Reworded ${quote(effect.oldText)} again`
        );
      } else {
        const left = effects.leftOut.some((entry) => entry.id === line.id);
        if (!left) throw new DataError("invalid", "That change didn't leave this out.");
        const out = next.excluded.includes(line.id);
        if (direction === "undo" ? !out : out) {
          throw new DataError(
            "conflict",
            direction === "undo" ? "This was put back already." : "This was left out again already."
          );
        }
        next.excluded =
          direction === "undo"
            ? next.excluded.filter((id) => id !== line.id)
            : [...next.excluded, line.id];
        said.push(direction === "undo" ? "Put back an item" : "Left an item out again");
      }
    }
    next = normalizeApplication(next, profile);

    const first = changes.values().next().value as ChangeRow;
    const summary =
      said.length === 1
        ? (said[0] as string)
        : `${direction === "undo" ? "Undid" : "Redid"} ${said.length} lines of ${first.actorClient ?? "an agent"}'s changes`;
    await writeApplication(tx, ctx, applicationId, before, next, summary);

    for (const change of changes.values()) {
      if (direction === "redo") {
        if (change.review !== "pending") await setReview(tx, ctx, change.id, "pending");
        continue;
      }
      const effects = lineEffects(
        normalizeApplication(change.before, profile),
        normalizeApplication(change.after, profile),
        profile
      );
      if (!hasLineEffects(effectsStillShowing(effects, next, profile))) {
        await setReview(tx, ctx, change.id, "undone");
      }
    }
    return { count: lines.length };
  });

/**
 * Every line the agent's pending changes show on the page, newest change first, as Undo all
 * reverts them: a line two changes reworded comes once for each, the newer first, since undoing
 * the newer brings the older one's wording back.
 */
export const pendingLines = async (
  tx: Tx,
  userId: string,
  applicationId: string
): Promise<{ lines: ChangeLine[]; created: string | null }> => {
  const row = await readApplication(tx, userId, applicationId);
  if (!row) throw notFound("Application");
  let state = toApplication(row);
  const profile = await currentResume(tx, userId);
  const rows = await tx
    .select()
    .from(schema.change)
    .where(
      and(
        eq(schema.change.userId, userId),
        eq(schema.change.targetKind, "application"),
        eq(schema.change.targetId, applicationId),
        eq(schema.change.review, "pending")
      )
    );
  const lines: ChangeLine[] = [];
  let created: string | null = null;
  for (const change of rows.sort((a, b) => b.seq - a.seq)) {
    if (!change.before) {
      created = change.id;
      continue;
    }
    if (!change.after) continue;
    const was = normalizeApplication(change.before, profile);
    const showing = effectsStillShowing(
      lineEffects(was, normalizeApplication(change.after, profile), profile),
      state,
      profile
    );
    // What the page reads once this change's lines are undone, for the older changes.
    state = { ...state, rewordings: [...state.rewordings], excluded: [...state.excluded] };
    for (const line of showing.reworded) {
      lines.push({ changeId: change.id, kind: "reword", itemId: line.itemId, field: line.field });
      const restored = findRewording(was, line.itemId, line.field);
      state.rewordings = [
        ...state.rewordings.filter(
          (rewording) => !(rewording.itemId === line.itemId && rewording.field === line.field)
        ),
        ...(restored ? [restored] : []),
      ];
    }
    for (const item of showing.leftOut) {
      lines.push({ changeId: change.id, kind: "leave-out", id: item.id });
      state.excluded = state.excluded.filter((id) => id !== item.id);
    }
  }
  return { lines, created };
};

/**
 * Undo all on the page: puts back every line the agent's pending changes still show, all or
 * none, and keeps the change that created the application, since reviewing it keeps it. Answers
 * with the lines it undid, for Redo.
 */
export const undoAllLines = async (
  ctx: DataContext,
  applicationId: string
): Promise<ChangeLine[]> => {
  const { lines, created } = await pendingLines(ctx.db, ctx.userId, applicationId);
  if (lines.length > 0) await reviseLines(ctx, applicationId, lines, "undo");
  if (created) {
    await ctx.db
      .update(schema.change)
      .set({
        review: "kept",
        reviewedAt: new Date(),
        reviewerKind: ctx.actor.kind,
        reviewerClient: null,
      })
      .where(and(eq(schema.change.id, created), eq(schema.change.review, "pending")));
  }
  return lines;
};

/**
 * Takes back a Keep: the user's kept agent changes to the application among `ids` wait for review
 * again. Changes that were undone, or that the user made, stay as they are.
 */
export const reopenChanges = async (
  ctx: DataContext,
  applicationId: string,
  ids: readonly string[]
): Promise<void> => {
  if (ids.length === 0) return;
  await ctx.db
    .update(schema.change)
    .set({ review: "pending", reviewedAt: null, reviewerKind: null, reviewerClient: null })
    .where(
      and(
        eq(schema.change.userId, ctx.userId),
        eq(schema.change.targetKind, "application"),
        eq(schema.change.targetId, applicationId),
        eq(schema.change.actorKind, "agent"),
        eq(schema.change.review, "kept"),
        inArray(schema.change.id, [...ids])
      )
    );
};
