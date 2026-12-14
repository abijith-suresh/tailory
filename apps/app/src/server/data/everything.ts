import { type Db, schema } from "../db";
import { type ApplicationRecord, listApplications } from "./applications";
import type { DataContext } from "./context";
import { getProfile, type ProfileRecord } from "./profile";

/** Everything Tailory keeps, in one JSON value: the profile and every application. */
export type DataExport = {
  format: "tailory-export";
  version: 1;
  exportedAt: string;
  profile: ProfileRecord;
  applications: ApplicationRecord[];
};

/** The profile and every application, archived ones too. */
export const exportEverything = async (
  ctx: Pick<DataContext, "db">,
  now = new Date()
): Promise<DataExport> => {
  const [profile, applications] = await Promise.all([getProfile(ctx), listApplications(ctx)]);
  return {
    format: "tailory-export",
    version: 1,
    exportedAt: now.toISOString(),
    profile,
    applications,
  };
};

/**
 * Erases everything Tailory keeps: the profile, applications and the change log. Returns how many
 * applications went.
 */
export const eraseEverything = async (db: Db): Promise<{ applications: number }> =>
  db.transaction(async (tx) => {
    const removed = await tx.delete(schema.application).returning({ id: schema.application.id });
    await tx.delete(schema.profile);
    await tx.delete(schema.change);
    return { applications: removed.length };
  });
