"use server";

// Server functions for the Profile page. Every write is logged as the
// person's own.

import { normalizeResume } from "@tailory/core";

import {
  type ImportResult,
  importProfile,
  loadProfile,
  type ProfileState,
  type SaveResult,
  saveProfile,
  toResumeInput,
} from "./profile-page";
import { type PrintedPreview, printProfilePreview } from "./render";
import { asUser } from "./state";

/** The profile, and what agents changed in it that waits. */
export async function getProfileState(): Promise<ProfileState> {
  return loadProfile(asUser());
}

/** Saves an edit made from `base`, the profile the page last had. */
export async function saveProfileEdit(base: unknown, next: unknown): Promise<SaveResult> {
  return saveProfile(asUser(), base, next);
}

/** Puts a resume read from a file in an empty profile or, with `replaces`, in place of any. */
export async function importProfileFile(
  resume: unknown,
  fileName: string,
  replaces: boolean
): Promise<ImportResult> {
  return importProfile(
    asUser(),
    resume,
    typeof fileName === "string" ? fileName : "",
    replaces === true
  );
}

/**
 * The profile as the editor has it, saved or not, printed for the preview with where each section
 * and entry lands. Nothing is written. Null when there is nothing to print yet.
 */
export async function previewProfile(resume: unknown): Promise<PrintedPreview | null> {
  return printProfilePreview(normalizeResume(toResumeInput(resume)));
}
