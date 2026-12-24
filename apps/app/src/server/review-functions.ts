"use server";

// Server functions for reviewing what agents changed, on any page.

import type { ChangeTarget, ShownEdit } from "./data";
import { answerReview, takeBackChange } from "./review";
import { asUser } from "./runtime";

/** Keeps the edits the page showed. Any that changed since go on waiting. */
export async function keepChanges(target: ChangeTarget, items: ShownEdit[]) {
  return answerReview(asUser(), "keep", { target, items });
}

/** Undoes the edits the page showed. Any that changed since stay as they are. */
export async function undoChanges(target: ChangeTarget, items: ShownEdit[]) {
  return answerReview(asUser(), "undo", { target, items });
}

/** Takes back one logged change: an undo, a keep, a move, an archive or an import. */
export async function undoLoggedChange(changeId: string) {
  return takeBackChange(asUser(), String(changeId));
}
