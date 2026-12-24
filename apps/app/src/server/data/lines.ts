import {
  type Application,
  findRewording,
  indexProfileItems,
  normalizeApplication,
} from "@tailory/core";

import { type Db, transaction } from "../db";
import { readApplication, writeApplication } from "./applications";
import { type DataContext, DataError, notFound } from "./context";
import { type ChangeRow, readChange, selectChanges, setReview } from "./log";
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

/** Change `id` when it was made to the application, or null. */
const changeTo = ({ db }: DataContext, applicationId: string, id: string) => {
  const row = readChange(db, id);
  return row?.targetKind === "application" && row.targetId === applicationId ? row : null;
};

const readChanges = (ctx: DataContext, applicationId: string, ids: string[]) => {
  const rows = new Map<string, ChangeRow>();
  for (const id of new Set(ids)) {
    const row = changeTo(ctx, applicationId, id);
    if (!row) throw notFound("Change");
    rows.set(id, row);
  }
  return rows;
};

/**
 * Undoes (`undo`) or does again (`redo`) single lines of an application's changes, all or none,
 * as one change of the caller's. Undo puts each line back as it printed before the change and,
 * once nothing of a change shows any more, marks that change undone. Redo puts the change's
 * wording back and marks the change pending again. Refuses with `conflict` when a line reads
 * differently from what the change left (undo) or from what it was before (redo).
 */
export const reviseLines = (
  ctx: DataContext,
  applicationId: string,
  lines: readonly ChangeLine[],
  direction: "undo" | "redo"
): { count: number } =>
  transaction(ctx.db, () => {
    const before = readApplication(ctx.db, applicationId);
    if (!before) throw notFound("Application");
    const profile = currentResume(ctx.db);
    const changes = readChanges(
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
    writeApplication(ctx, applicationId, before, next, summary);

    for (const change of changes.values()) {
      if (direction === "redo") {
        if (change.review !== "pending") setReview(ctx, change.id, "pending");
        continue;
      }
      const effects = lineEffects(
        normalizeApplication(change.before, profile),
        normalizeApplication(change.after, profile),
        profile
      );
      if (!hasLineEffects(effectsStillShowing(effects, next, profile))) {
        setReview(ctx, change.id, "undone");
      }
    }
    return { count: lines.length };
  });

/**
 * Every line the agent's pending changes show on the page, newest change first, as Undo all
 * reverts them: a line two changes reworded comes once for each, the newer first, since undoing
 * the newer brings the older one's wording back.
 */
export const pendingLines = (
  db: Db,
  applicationId: string
): { lines: ChangeLine[]; created: string | null } => {
  let state = readApplication(db, applicationId);
  if (!state) throw notFound("Application");
  const profile = currentResume(db);
  const target = { kind: "application", id: applicationId } as const;
  const lines: ChangeLine[] = [];
  let created: string | null = null;
  for (const change of selectChanges(db, { target, review: "pending" })) {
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
export const undoAllLines = (ctx: DataContext, applicationId: string): ChangeLine[] => {
  const { lines, created } = pendingLines(ctx.db, applicationId);
  if (lines.length > 0) reviseLines(ctx, applicationId, lines, "undo");
  if (created) setReview(ctx, created, "kept");
  return lines;
};

/**
 * Takes back a Keep: the user's kept agent changes to the application among `ids` wait for review
 * again. Changes that were undone, or that the user made, stay as they are.
 */
export const reopenChanges = (
  ctx: DataContext,
  applicationId: string,
  ids: readonly string[]
): void =>
  transaction(ctx.db, () => {
    for (const id of ids) {
      const row = changeTo(ctx, applicationId, id);
      if (row?.actorKind === "agent" && row.review === "kept") setReview(ctx, id, "pending");
    }
  });
