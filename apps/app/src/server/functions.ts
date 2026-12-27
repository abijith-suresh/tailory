"use server";

// Server functions the pages call.

import { eraseData, exportFile } from "./actions";
import { createDownloadPath } from "./downloads";
import {
  createApplicationFromForm,
  editApplication,
  getApplicationPdf,
  getBoardView,
  listPageResults,
} from "./pages";
import { undoFromSettings } from "./restore";
import { asUser, getDb } from "./state";

// ── Applications ─────────────────────────────────────────────────────────────────────────────

/** The board's cards: every application, archived ones too, most recently moved first. */
export async function getBoard() {
  return getBoardView(asUser());
}

/** An application's PDF as it prints, base64, for its card's thumbnail; null if nothing prints. */
export async function getCardPdf(id: string) {
  return getApplicationPdf(asUser(), String(id));
}

/** Page results for the cards on the board, by application id. */
export async function getPageResults(ids: string[]) {
  return listPageResults(asUser(), Array.isArray(ids) ? ids.map(String) : []);
}

/**
 * Starts an application from the New application dialog: company, role, and optionally the
 * posting link and job description. It keeps the whole profile, in the profile's section order.
 */
export async function newApplication(input: unknown) {
  return createApplicationFromForm(asUser(), input);
}

/** One edit from the Application screen; see applicationEditInput. */
export async function changeApplication(id: string, edit: unknown) {
  return editApplication(asUser(), String(id), edit);
}

/**
 * A link that downloads an application's resume, good for an hour. The path is
 * relative, so it works on whatever loopback address the page was opened at.
 */
export async function getDownloadUrl(id: string, format: "pdf" | "json") {
  return createDownloadPath({
    applicationId: String(id),
    format: format === "json" ? "json" : "pdf",
  });
}

// ── Settings › Data ──────────────────────────────────────────────────────────────────────────

/** The profile and every application, as one JSON file to save. */
export async function exportAllData() {
  return exportFile(asUser());
}

/** Brings back what the last restore replaced: the copy the page showed, made at `until`. */
export async function undoLastRestore(until: string) {
  return undoFromSettings(getDb(), String(until));
}

/** Erases the profile, every application and the change log. */
export async function eraseAllData() {
  return eraseData(asUser());
}
