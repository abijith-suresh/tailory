import { EMPTY_RESUME, normalizeResume, type ResumeSchema, replaceResume } from "@tailory/core";

import { schema } from "../db";
import {
  type DataContext,
  PROFILE_TARGET_ID,
  recordChange,
  sameJson,
  type Tx,
  type Written,
} from "./context";

/** The profile. `updatedAt` is null until the first write. */
export type ProfileRecord = { resume: ResumeSchema; updatedAt: string | null };

export const emptyProfile = (): ResumeSchema => normalizeResume(structuredClone(EMPTY_RESUME));

/** The stored profile row, or null before the first write. Locks the row inside a write. */
export const readProfile = async (tx: Tx, lock = false) => {
  const query = tx.select().from(schema.profile);
  const [row] = await (lock ? query.for("update") : query);
  return row ?? null;
};

/** The profile applications resolve against: empty when there is none yet. */
export const currentResume = async (tx: Tx, lock = false) =>
  (await readProfile(tx, lock))?.resume ?? emptyProfile();

/** The profile, empty before the first write. */
export const getProfile = async (ctx: Pick<DataContext, "db">) => {
  const row = await readProfile(ctx.db);
  return {
    resume: row?.resume ?? emptyProfile(),
    updatedAt: row?.updatedAt.toISOString() ?? null,
  } satisfies ProfileRecord;
};

/**
 * Stores `resume` as the profile, or `null` to remove it, and logs the change. Runs inside the
 * caller's transaction, which has already locked the row and checked that the value changes.
 */
export const writeProfile = async (
  tx: Tx,
  ctx: DataContext,
  before: ResumeSchema | null,
  resume: ResumeSchema | null,
  summary: string,
  undoes: string | null = null
) => {
  const now = new Date();
  if (resume) {
    await tx
      .insert(schema.profile)
      .values({ resume, updatedAt: now })
      .onConflictDoUpdate({ target: schema.profile.id, set: { resume, updatedAt: now } });
  } else {
    await tx.delete(schema.profile);
  }
  const change = await recordChange(
    tx,
    ctx,
    { targetKind: "profile", targetId: PROFILE_TARGET_ID, summary, before, after: resume, undoes },
    now
  );
  const record: ProfileRecord = { resume: resume ?? emptyProfile(), updatedAt: now.toISOString() };
  return { record, change };
};

export type ProfileUpdate = (current: ResumeSchema) => ResumeSchema;

/**
 * Changes the profile with `update`, which gets the current profile and returns the new one.
 * The result is normalized (entries, bullets and links get ids; a link's network is read from
 * its URL) and the change is logged. Nothing is written or logged when the profile comes out
 * the same.
 */
export const updateProfile = async (
  ctx: DataContext,
  update: ProfileUpdate,
  summary = "Updated the profile"
): Promise<Written<ProfileRecord>> =>
  ctx.db.transaction(async (tx) => {
    const row = await readProfile(tx, true);
    const current = row?.resume ?? emptyProfile();
    const next = normalizeResume(update(structuredClone(current)));
    if (sameJson(current, next)) {
      return {
        resume: current,
        updatedAt: row?.updatedAt.toISOString() ?? null,
        changed: false,
      };
    }
    const { record } = await writeProfile(tx, ctx, row?.resume ?? null, next, summary);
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
