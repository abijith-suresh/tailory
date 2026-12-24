"use server";

// Server functions for the Application page.

import {
  getApplicationPage,
  keepEveryChange,
  removeApplication,
  reopenKept,
  reviseChangeLines,
  undoEveryLine,
} from "./application-page";
import { asUser } from "./runtime";

/** The page: the printed resume, its fit, the job, and the agent's changes as marks. */
export async function getApplicationPageView(id: string) {
  return getApplicationPage(asUser(), String(id));
}

/** Undoes single lines of the agent's changes: puts back what they printed before. */
export async function undoChangeLines(applicationId: string, lines: unknown) {
  return reviseChangeLines(asUser(), String(applicationId), lines, "undo");
}

/** Does undone lines again, after Undo. */
export async function redoChangeLines(applicationId: string, lines: unknown) {
  return reviseChangeLines(asUser(), String(applicationId), lines, "redo");
}

/** Undoes every line the agent's pending changes show, all or none. */
export async function undoAllChangeLines(applicationId: string) {
  return undoEveryLine(asUser(), String(applicationId));
}

/** Keeps every pending change to the application. */
export async function keepAllChanges(applicationId: string) {
  return keepEveryChange(asUser(), String(applicationId));
}

/** Takes back a Keep. */
export async function reopenChanges(applicationId: string, ids: unknown) {
  return reopenKept(asUser(), String(applicationId), ids);
}

/** Deletes the application. */
export async function deleteApplicationById(id: string) {
  return removeApplication(asUser(), String(id));
}
