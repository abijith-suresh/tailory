import { normalizeResume, type ResumeSchema, replaceResume } from "@tailory/core";

import { sameJson } from "../../lib/edits";
import { transaction } from "../db";
import type { DataContext, Written } from "./context";
import { type ProfileRecord, profileTree, readProfile, readVersion, save } from "./store";

const PROFILE = { kind: "profile" } as const;

/** The profile, empty before the first write. */
export const getProfile = ({ db }: Pick<DataContext, "db">): ProfileRecord => readProfile(db);

/** The profile without what agents changed that waits: what the person last accepted. */
export const acceptedProfile = ({ db }: Pick<DataContext, "db">): ResumeSchema => {
  const accepted = readVersion(db, PROFILE)?.pending?.accepted;
  return accepted ? normalizeResume(accepted as unknown as ResumeSchema) : readProfile(db).resume;
};

export type ProfileUpdate = (current: ResumeSchema) => ResumeSchema;

/**
 * Changes the profile with `update`, which gets the current profile and returns the new one.
 * The result is normalized (entries, bullets and links get ids; a link's network is read from
 * its URL) and the change is logged. Nothing is written or logged when the profile comes out
 * the same. `whole` when the caller chose all of it, so only a section order is left to review.
 */
export const updateProfile = (
  ctx: DataContext,
  update: ProfileUpdate,
  summary: string | ((before: ResumeSchema, after: ResumeSchema) => string) = "Updated the profile",
  whole = false
): Written<ProfileRecord> =>
  transaction(ctx.db, () => {
    const current = readProfile(ctx.db);
    const next = normalizeResume(update(structuredClone(current.resume)));
    if (sameJson(current.resume, next)) return { ...current, changed: false };
    save(
      ctx,
      PROFILE,
      readVersion(ctx.db, PROFILE),
      profileTree(next),
      typeof summary === "string" ? summary : summary(current.resume, next),
      whole
    );
    return { ...readProfile(ctx.db), changed: true };
  });

/**
 * Replaces the whole profile, as an import does. What is the same keeps its id (see core's
 * replaceResume).
 */
export const replaceProfile = (
  ctx: DataContext,
  resume: ResumeSchema,
  summary = "Replaced the profile"
) => updateProfile(ctx, (current) => replaceResume(current, resume), summary, true);
