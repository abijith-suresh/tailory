"use server";

// Server functions for the Application page. Each acts as the signed-in user (or the local user).

import {
  getApplicationPage,
  keepEveryChange,
  removeApplication,
  reopenKept,
  reviseChangeLines,
  undoEveryLine,
} from "./application-page";
import type { DataContext } from "./data";
import { getDatabase } from "./runtime";
import { requireViewer } from "./session";

const asUser = async (): Promise<DataContext> => {
  const viewer = await requireViewer();
  const { db } = await getDatabase();
  return { db, userId: viewer.id, actor: { kind: "user" } };
};

/** The page: the printed resume, its fit, the job, and the agent's changes as marks. */
export async function getApplicationPageView(id: string) {
  return getApplicationPage(await asUser(), String(id));
}

/** Undoes single lines of the agent's changes: puts back what they printed before. */
export async function undoChangeLines(applicationId: string, lines: unknown) {
  return reviseChangeLines(await asUser(), String(applicationId), lines, "undo");
}

/** Does undone lines again, after Undo. */
export async function redoChangeLines(applicationId: string, lines: unknown) {
  return reviseChangeLines(await asUser(), String(applicationId), lines, "redo");
}

/** Undoes every line the agent's pending changes show, all or none. */
export async function undoAllChangeLines(applicationId: string) {
  return undoEveryLine(await asUser(), String(applicationId));
}

/** Keeps every pending change to the application. */
export async function keepAllChanges(applicationId: string) {
  return keepEveryChange(await asUser(), String(applicationId));
}

/** Takes back a Keep. */
export async function reopenChanges(applicationId: string, ids: unknown) {
  return reopenKept(await asUser(), String(applicationId), ids);
}

/** Deletes the application. */
export async function deleteApplicationById(id: string) {
  return removeApplication(await asUser(), String(id));
}
