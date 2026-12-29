"use server";

// Server functions for the Tailor page. Every write is logged as the
// person's own. Edits to the application go through
// changeApplication in functions.ts.

import type { TailoredPreview } from "./render";
import { asUser } from "./state";
import { loadTailor, previewTailor, rewordInProfile, type TailorState } from "./tailor-page";

/** The application and the profile it takes from; null for an id the caller doesn't have. */
export async function getTailorState(id: string): Promise<TailorState | null> {
  return loadTailor(asUser(), String(id));
}

/**
 * The application as the page has it, saved or not, printed for the preview with its page
 * result.
 */
export async function previewTailored(id: string, draft: unknown): Promise<TailoredPreview | null> {
  return previewTailor(asUser(), String(id), draft);
}

/** Rewords a line in the profile too, and drops the application's own wording of it. */
export async function saveRewordToProfile(id: string, input: unknown) {
  return rewordInProfile(asUser(), String(id), input);
}
