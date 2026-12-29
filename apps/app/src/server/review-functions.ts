"use server";

// Server functions for reviewing what agents changed, on any page.

import type { ChangeTarget, ShownEdit } from "./data";
import { answerReview, takeBackChange } from "./review";
import { asUser } from "./state";

/** Keeps the edits the page showed. Any that changed since go on waiting. */
export async function keepChanges(target: ChangeTarget, items: ShownEdit[]) {
  return answerReview(asUser(), "keep", { target, items });
}

/**
 * Undoes some of the edits the page showed. Any that changed since stay as they are. `seen` is all
 * the page showed: an application with more than that waiting in it isn't deleted.
 */
export async function undoChanges(target: ChangeTarget, items: ShownEdit[], seen: ShownEdit[]) {
  return answerReview(asUser(), "undo", { target, items, seen });
}

/** Takes back one logged change: an undo, a keep, a move, an archive or an import. */
export async function undoLoggedChange(changeId: string) {
  return takeBackChange(asUser(), String(changeId));
}
