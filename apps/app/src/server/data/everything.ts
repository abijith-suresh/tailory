import { type Db, transaction } from "../db";
import { listApplications } from "./applications";
import type { DataContext } from "./context";
import { getProfile } from "./profile";
import type { ApplicationRecord, ProfileRecord } from "./store";

/** Everything Tailory keeps, in one JSON value: the profile and every application. */
export type DataExport = {
  format: "tailory-export";
  version: 1;
  exportedAt: string;
  profile: ProfileRecord;
  applications: ApplicationRecord[];
};

/** The profile and every application, archived ones too. */
export const exportEverything = (ctx: Pick<DataContext, "db">, now = new Date()): DataExport => ({
  format: "tailory-export",
  version: 1,
  exportedAt: now.toISOString(),
  profile: getProfile(ctx),
  applications: listApplications(ctx),
});

/**
 * Erases everything Tailory keeps: the profile, applications and the change log. Returns how many
 * applications went.
 */
export const eraseEverything = (db: Db): { applications: number } => {
  const applications = transaction(db, () => {
    const { changes } = db.prepare("DELETE FROM application").run();
    db.exec("DELETE FROM profile; DELETE FROM change");
    return Number(changes);
  });
  // SQLite keeps deleted text in the file's free pages until the file is rebuilt.
  db.exec("VACUUM");
  return { applications };
};
