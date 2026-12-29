import { createHash } from "node:crypto";

import { sameJson } from "../../lib/edits";
import { type Db, transaction } from "../db";
import { listApplications } from "./applications";
import { type DataContext, DataError } from "./context";
import { appendChange, type LoggedChange, readLog } from "./log";
import { getProfile } from "./profile";
import { keepSentIn } from "./sent";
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
export const EXPORT_VERSION = 4;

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
  return row ? { data: keepSentIn(JSON.parse(row.data)), restored: row.restored } : null;
};

const keep = (db: Db, data: DataExport | null, restored: string | null) => {
  db.exec("DELETE FROM replaced");
  if (!data || isEmpty(data)) return;
  db.prepare("INSERT INTO replaced (id, data, restored) VALUES (1, ?, ?)").run(
    JSON.stringify(data),
    restored
  );
};

/** What the last restore replaced, or null. Its `exportedAt` is when it was replaced. */
export const readReplaced = (db: Db): DataExport | null => readKept(db)?.data ?? null;

/** Whether there is nothing here for a restore or its undo to keep. */
export const holdsNothing = (db: Db) => isEmpty(exportEverything({ db }));

const contents = ({ profile, applications, changes }: DataExport) => [
  profile,
  applications,
  changes,
];

/**
 * What restoring `data` over what is here now leaves Undo with (`copy`), and the older copy it
 * deletes (`drops`). Replacing what a restore just put there, untouched, keeps the older copy: what
 * is there came from a file the person still has. So does replacing nothing.
 */
export const planRestore = (db: Db, data: DataExport) => {
  const current = exportEverything({ db });
  const kept = readKept(db);
  const stays = kept !== null && (kept.restored === digest(current) || isEmpty(current));
  const copy = stays ? kept.data : isEmpty(current) ? null : current;
  // Nothing is lost when what it holds is here already, or is what comes.
  const lost =
    kept !== null &&
    !stays &&
    [current, data].every((other) => !sameJson(contents(kept.data), contents(other)));
  return { current, copy, drops: lost ? kept.data : null };
};

/**
 * Replaces everything with `data`, all or nothing, and keeps what was there so it can be undone.
 * `drops` is when the copy the person agreed to delete was made: refused when another would go.
 */
export const restoreEverything = (db: Db, data: DataExport, drops: string | null = null): void =>
  transaction(db, () => {
    const plan = planRestore(db, data);
    if ((plan.drops?.exportedAt ?? null) !== drops) {
      throw new DataError(
        "conflict",
        "What’s here changed since you looked, so nothing was restored"
      );
    }
    putEverything(db, data);
    keep(db, plan.copy, digest(exportEverything({ db })));
  });

/**
 * Brings back the copy made at `until`, and keeps what it takes the place of. Refused when the
 * copy is another one now.
 */
export const undoRestore = (db: Db, until: string): void =>
  transaction(db, () => {
    const kept = readKept(db);
    if (kept?.data.exportedAt !== until) {
      throw new DataError(
        "conflict",
        "What Undo brings back changed since you looked, so nothing was undone"
      );
    }
    const current = exportEverything({ db });
    putEverything(db, kept.data);
    keep(db, current, null);
  });
