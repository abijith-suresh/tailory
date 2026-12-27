import { createHash } from "node:crypto";

import { type Db, transaction } from "../db";
import { listApplications } from "./applications";
import { type DataContext, DataError } from "./context";
import { appendChange, type LoggedChange, readLog } from "./log";
import { getProfile } from "./profile";
import {
  type ApplicationRecord,
  type Pending,
  type ProfileRecord,
  putApplication,
  putProfile,
  readVersion,
} from "./store";

export const EXPORT_FORMAT = "tailory-export";
/** Goes up when what an export holds changes. */
export const EXPORT_VERSION = 2;

/**
 * Everything Tailory keeps, in one JSON value: the profile and every application, each with what
 * waits for review in it, and the change log.
 */
export type DataExport = {
  format: typeof EXPORT_FORMAT;
  version: typeof EXPORT_VERSION;
  exportedAt: string;
  profile: ProfileRecord & { pending: Pending | null };
  /** Most recently changed first. */
  applications: (ApplicationRecord & { pending: Pending | null })[];
  /** Oldest first. */
  changes: LoggedChange[];
};

/** The profile and every application, archived ones too, and the change log. */
export const exportEverything = (ctx: Pick<DataContext, "db">, now = new Date()): DataExport => {
  const { db } = ctx;
  return {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    exportedAt: now.toISOString(),
    profile: {
      ...getProfile(ctx),
      pending: readVersion(db, { kind: "profile" })?.pending ?? null,
    },
    applications: listApplications(ctx).map((application) => ({
      ...application,
      pending: readVersion(db, { kind: "application", id: application.id })?.pending ?? null,
    })),
    changes: readLog(db),
  };
};

const deleteData = (db: Db) => {
  const { changes } = db.prepare("DELETE FROM application").run();
  db.exec("DELETE FROM profile; DELETE FROM change");
  return Number(changes);
};

/**
 * Erases everything Tailory keeps: the profile, applications, the change log and what a restore
 * replaced. Returns how many applications went.
 */
export const eraseEverything = (db: Db): { applications: number } => {
  const applications = transaction(db, () => {
    db.exec("DELETE FROM replaced");
    return deleteData(db);
  });
  // SQLite keeps deleted text in the file's free pages until the file is rebuilt.
  db.exec("VACUUM");
  return { applications };
};

/** Puts `data` where everything is now, as it stands. */
const putEverything = (db: Db, { profile, applications, changes }: DataExport) => {
  deleteData(db);
  if (profile.updatedAt) putProfile(db, profile.resume, profile.updatedAt, profile.pending);
  // The last written orders applications changed in the same millisecond.
  for (const { updatedAt, pending, ...application } of applications.toReversed()) {
    putApplication(db, application, updatedAt, pending);
  }
  for (const change of changes) appendChange(db, change);
};

const isEmpty = ({ profile, applications, changes }: DataExport) =>
  !profile.updatedAt && applications.length === 0 && changes.length === 0;

const digest = ({ profile, applications, changes }: DataExport) =>
  createHash("sha256")
    .update(JSON.stringify([profile, applications, changes]))
    .digest("base64url");

const readKept = (db: Db) => {
  const row = db.prepare("SELECT data, restored FROM replaced").get() as
    | { data: string; restored: string | null }
    | undefined;
  return row ? { data: JSON.parse(row.data) as DataExport, restored: row.restored } : null;
};

const keep = (db: Db, data: DataExport, restored: string | null) => {
  db.exec("DELETE FROM replaced");
  if (isEmpty(data)) return;
  db.prepare("INSERT INTO replaced (id, data, restored) VALUES (1, ?, ?)").run(
    JSON.stringify(data),
    restored
  );
};

/** What the last restore replaced, or null. Its `exportedAt` is when it was replaced. */
export const readReplaced = (db: Db): DataExport | null => readKept(db)?.data ?? null;

/**
 * Replaces everything with `data`, all or nothing, and keeps what was there so it can be undone.
 * Restoring again before anything changes keeps the older copy instead: what is there came from a
 * file the person still has.
 */
export const restoreEverything = (db: Db, data: DataExport): void =>
  transaction(db, () => {
    const current = exportEverything({ db });
    const kept = readKept(db);
    const untouched = kept?.restored === digest(current);
    putEverything(db, data);
    keep(db, untouched ? kept.data : current, digest(exportEverything({ db })));
  });

/** Brings back what the last restore replaced, and keeps what it takes the place of. */
export const undoRestore = (db: Db): void =>
  transaction(db, () => {
    const kept = readKept(db);
    if (!kept) throw new DataError("not_found", "There is no restore to undo");
    const current = exportEverything({ db });
    putEverything(db, kept.data);
    keep(db, current, null);
  });
