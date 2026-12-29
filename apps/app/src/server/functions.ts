"use server";

// Server functions the pages call.

import { eraseData, exportFile } from "./actions";
import { createDownloadPath } from "./downloads";
import { createApplicationFromForm, editApplication, getBoardView, getCard } from "./pages";
import { undoFromSettings } from "./restore";
import { asUser, getDb } from "./state";

// ── Applications ─────────────────────────────────────────────────────────────────────────────

/** The board's cards: every application, archived ones too, most recently moved first. */
export async function getBoard() {
  return getBoardView(asUser());
}

/** What a card shows of an application's resume: its PDF, base64, and how it falls on its pages. */
export async function getCardPrint(id: string) {
  return getCard(asUser(), String(id));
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
 * A link that downloads an application's resume, or the profile's for a null id, good for an
 * hour. The path is relative, so it works on whatever loopback address the page was opened at.
 */
export async function getDownloadUrl(id: string | null, format: "pdf" | "json") {
  return createDownloadPath({
    applicationId: id === null ? null : String(id),
    format: format === "json" ? "json" : "pdf",
  });
}

// ── Settings ─────────────────────────────────────────────────────────────────────────────────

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
