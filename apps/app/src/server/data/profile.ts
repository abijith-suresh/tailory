import { EMPTY_RESUME, normalizeResume, type ResumeSchema, replaceResume } from "@tailory/core";

import { type Db, transaction } from "../db";
import { type DataContext, sameJson, type Written } from "./context";
import { recordChange } from "./log";

/** The profile. `updatedAt` is null until the first write. */
export type ProfileRecord = { resume: ResumeSchema; updatedAt: string | null };

export const emptyProfile = (): ResumeSchema => normalizeResume(structuredClone(EMPTY_RESUME));

/** The stored profile, or null before the first write. */
export const readProfile = (db: Db): { resume: ResumeSchema; updatedAt: string } | null => {
  const row = db.prepare("SELECT resume, updatedAt FROM profile").get() as
    | { resume: string; updatedAt: string }
    | undefined;
  return row ? { resume: JSON.parse(row.resume), updatedAt: row.updatedAt } : null;
};

/** The profile applications resolve against: empty when there is none yet. */
export const currentResume = (db: Db) => readProfile(db)?.resume ?? emptyProfile();

/** The profile, empty before the first write. */
export const getProfile = ({ db }: Pick<DataContext, "db">): ProfileRecord =>
  readProfile(db) ?? { resume: emptyProfile(), updatedAt: null };

/**
 * Stores `resume` as the profile, or `null` to remove it, and logs the change. Runs inside the
 * caller's transaction, which has already checked that the value changes.
 */
export const writeProfile = (
  ctx: DataContext,
  before: ResumeSchema | null,
  resume: ResumeSchema | null,
  summary: string,
  undoes: string | null = null
) => {
  const now = new Date().toISOString();
  if (resume) {
    ctx.db
      .prepare("INSERT OR REPLACE INTO profile (id, updatedAt, resume) VALUES (1, ?, ?)")
      .run(now, JSON.stringify(resume));
  } else {
    ctx.db.exec("DELETE FROM profile");
  }
  const change = recordChange(
    ctx,
    { kind: "profile" },
    { summary, before, after: resume, undoes },
    now
  );
  const record: ProfileRecord = { resume: resume ?? emptyProfile(), updatedAt: now };
  return { record, change };
};

export type ProfileUpdate = (current: ResumeSchema) => ResumeSchema;

/**
 * Changes the profile with `update`, which gets the current profile and returns the new one.
 * The result is normalized (entries, bullets and links get ids; a link's network is read from
 * its URL) and the change is logged. Nothing is written or logged when the profile comes out
 * the same.
 */
export const updateProfile = (
  ctx: DataContext,
  update: ProfileUpdate,
  summary = "Updated the profile"
): Written<ProfileRecord> =>
  transaction(ctx.db, () => {
    const row = readProfile(ctx.db);
    const current = row?.resume ?? emptyProfile();
    const next = normalizeResume(update(structuredClone(current)));
    if (sameJson(current, next)) {
      return { resume: current, updatedAt: row?.updatedAt ?? null, changed: false };
    }
    const { record } = writeProfile(ctx, row?.resume ?? null, next, summary);
    return { ...record, changed: true };
  });

/**
 * Replaces the whole profile, as an import does. What is the same keeps its id (see core's
 * replaceResume).
 */
export const replaceProfile = (
  ctx: DataContext,
  resume: ResumeSchema,
  summary = "Replaced the profile"
) => updateProfile(ctx, (current) => replaceResume(current, resume), summary);
