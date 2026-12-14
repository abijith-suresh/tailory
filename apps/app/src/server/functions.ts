"use server";

// Server functions the pages call.

import {
  eraseData,
  exportFile,
  keepAll,
  keepOne,
  pendingChangesView,
  undoAll,
  undoOne,
} from "./actions";
import { createDownloadLink } from "./downloads";
import {
  createApplicationFromForm,
  editApplication,
  getApplicationPdf,
  getApplicationView,
  getBoardView,
  listPageResults,
  undoApplicationChange,
} from "./pages";
import { asUser } from "./runtime";

// ── Applications ─────────────────────────────────────────────────────────────────────────────

/** The board's cards: every application, archived ones too, most recently moved first. */
export async function getBoard() {
  return getBoardView(await asUser());
}

/** An application's PDF as it prints, base64, for its card's thumbnail; null if nothing prints. */
export async function getCardPdf(id: string) {
  return getApplicationPdf(await asUser(), String(id));
}

/** Page results for the cards on the board, by application id. */
export async function getPageResults(ids: string[]) {
  return listPageResults(await asUser(), Array.isArray(ids) ? ids.map(String) : []);
}

/** Everything the Application screen shows, or null for an unknown id. */
export async function getApplicationScreen(id: string) {
  return getApplicationView(await asUser(), String(id));
}

/**
 * Starts an application from the New application dialog: company, role, and optionally the
 * posting link and job description. It keeps the whole profile, in the profile's section order.
 */
export async function newApplication(input: unknown) {
  return createApplicationFromForm(await asUser(), input);
}

/** One edit from the Application screen; see applicationEditInput. */
export async function changeApplication(id: string, edit: unknown) {
  return editApplication(await asUser(), String(id), edit);
}

export async function undoApplication(id: string, changeId: string) {
  return undoApplicationChange(await asUser(), String(id), String(changeId));
}

/**
 * A link that downloads an application's resume, the same kind export_resume gives agents. The
 * path is relative, so it works on whatever loopback address the page was opened at.
 */
export async function getDownloadUrl(id: string, format: "pdf" | "json") {
  return createDownloadLink("", {
    applicationId: String(id),
    format: format === "json" ? "json" : "pdf",
  }).url;
}

// ── Reviewing the agent's changes ────────────────────────────────────────────────────────────

/**
 * An application's pending agent changes, newest first, with what each shows on the page: the
 * lines it reworded and the items it left out. Null for an unknown id.
 */
export async function getPendingChanges(applicationId: string) {
  return pendingChangesView(await asUser(), String(applicationId));
}

/** Keeps one of the agent's changes. */
export async function keepAgentChange(changeId: string) {
  return keepOne(await asUser(), String(changeId));
}

/** Undoes one change, and marks it undone. */
export async function undoAgentChange(changeId: string) {
  return undoOne(await asUser(), String(changeId));
}

/** Keeps every pending change to an application. */
export async function keepAllAgentChanges(applicationId: string) {
  return keepAll(await asUser(), String(applicationId));
}

/** Undoes every pending change to an application, all or none. */
export async function undoAllAgentChanges(applicationId: string) {
  return undoAll(await asUser(), String(applicationId));
}

// ── Settings › Data ──────────────────────────────────────────────────────────────────────────

/** The profile and every application, as one JSON file to save. */
export async function exportAllData() {
  return exportFile(await asUser());
}

/** Erases the profile, every application and the change log. */
export async function eraseAllData() {
  return eraseData(await asUser());
}
