"use server";

// Server functions for the Tailor page. Each acts as the signed-in user (or the local user), and
// every write is logged with the user as its author. Edits to the application go through
// changeApplication in functions.ts.

import type { DataContext } from "./data";
import { getDatabase } from "./runtime";
import { requireViewer } from "./session";
import {
  loadTailor,
  previewTailor,
  rewordInProfile,
  type TailorPreview,
  type TailorState,
} from "./tailor-page";

const asUser = async (): Promise<DataContext> => {
  const viewer = await requireViewer();
  const { db } = await getDatabase();
  return { db, userId: viewer.id, actor: { kind: "user" } };
};

/** The application and the profile it takes from; null for an id the caller doesn't have. */
export async function getTailorState(id: string): Promise<TailorState | null> {
  return loadTailor(await asUser(), String(id));
}

/**
 * The application as the page has it, saved or not, printed for the preview with its page
 * result. With `trail`, also the measured steps the fit moment counts down through.
 */
export async function previewTailored(
  id: string,
  draft: unknown,
  trail = false
): Promise<TailorPreview | null> {
  return previewTailor(await asUser(), String(id), draft, { trail: trail === true });
}

/** Rewords a line in the profile too, and drops the application's own wording of it. */
export async function saveRewordToProfile(id: string, input: unknown) {
  return rewordInProfile(await asUser(), String(id), input);
}
