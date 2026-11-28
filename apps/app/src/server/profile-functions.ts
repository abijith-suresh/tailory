"use server";

// Server functions for the Profile page. Each acts as the signed-in user (or the local user), and
// every write is logged with the user as its author.

import { normalizeResume } from "@tailory/core";

import type { DataContext } from "./data";
import {
  importProfile,
  loadProfile,
  type ProfileState,
  type SaveResult,
  saveProfile,
  toResumeInput,
  undoProfileChange,
} from "./profile-page";
import { type PrintedPreview, printProfilePreview } from "./render";
import { getDatabase } from "./runtime";
import { requireViewer } from "./session";

const asUser = async (): Promise<DataContext> => {
  const viewer = await requireViewer();
  const { db } = await getDatabase();
  return { db, userId: viewer.id, actor: { kind: "user" } };
};

/** The profile and its recent changes. */
export async function getProfileState(): Promise<ProfileState> {
  return loadProfile(await asUser());
}

/** Saves an edit made from `base`, the profile the page last had. */
export async function saveProfileEdit(base: unknown, next: unknown): Promise<SaveResult> {
  return saveProfile(await asUser(), base, next);
}

/** Replaces the profile with a resume read from a file. */
export async function importProfileFile(resume: unknown, fileName: string): Promise<SaveResult> {
  return importProfile(await asUser(), resume, typeof fileName === "string" ? fileName : "");
}

/** Undoes the newest change to the profile. */
export async function undoProfileEdit(changeId: string): Promise<SaveResult> {
  return undoProfileChange(await asUser(), String(changeId));
}

/**
 * The profile as the editor has it, saved or not, printed for the preview with where each section
 * and entry lands. Nothing is written. Null when there is nothing to print yet.
 */
export async function previewProfile(resume: unknown): Promise<PrintedPreview | null> {
  await requireViewer();
  return printProfilePreview(normalizeResume(toResumeInput(resume)));
}
