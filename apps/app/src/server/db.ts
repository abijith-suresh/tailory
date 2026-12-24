import { chmodSync, existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

// One person's data in one SQLite file: a single profile, their applications, and the change log.

export type Db = DatabaseSync;

/** The data folder can't be opened, for a reason the person can act on. */
export class DatabaseError extends Error {
  override name = "DatabaseError";
}

export const databaseFile = (dataDir: string) => path.join(dataDir, "tailory.db");

/** Creates the data folder, and keeps other accounts on this computer out of it. */
export const prepareDataDir = (dataDir: string) => {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  chmodSync(dataDir, 0o700);
};

/**
 * The schema, as the steps that build it. `user_version` in the file counts the steps it has had.
 * To change the schema, add a step; never edit one that has shipped.
 *
 * Times are ISO strings in UTC, so they sort as text. `resume`, `data`, `before` and `after` are
 * JSON. In `change`, `seq` orders changes exactly, since several can share a millisecond.
 */
const SCHEMA_STEPS = [
  `
  CREATE TABLE profile (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    updatedAt TEXT NOT NULL,
    resume TEXT NOT NULL
  ) STRICT;

  CREATE TABLE application (
    id TEXT PRIMARY KEY,
    company TEXT NOT NULL,
    role TEXT NOT NULL,
    status TEXT NOT NULL,
    archived INTEGER NOT NULL,
    createdAt TEXT NOT NULL,
    updatedAt TEXT NOT NULL,
    data TEXT NOT NULL
  ) STRICT;

  CREATE TABLE change (
    seq INTEGER PRIMARY KEY,
    id TEXT NOT NULL UNIQUE,
    targetKind TEXT NOT NULL,
    targetId TEXT NOT NULL,
    actorKind TEXT NOT NULL,
    actorClient TEXT,
    summary TEXT NOT NULL,
    undoes TEXT,
    createdAt TEXT NOT NULL,
    review TEXT NOT NULL,
    reviewedAt TEXT,
    reviewerKind TEXT,
    reviewerClient TEXT,
    before TEXT,
    after TEXT
  ) STRICT;

  CREATE INDEX change_target ON change (targetKind, targetId, seq);
  `,
];

/** How long to wait for another Tailory to let go, which a command does within a moment. */
const LOCK_WAIT_MS = 2_000;

const SQLITE_BUSY = 5;
const isBusy = (error: unknown) => (error as { errcode?: number }).errcode === SQLITE_BUSY;

const updateSchema = (db: Db, file: string) => {
  const { user_version } = db.prepare("PRAGMA user_version").get() as { user_version: number };
  if (user_version > SCHEMA_STEPS.length) {
    throw new DatabaseError(
      `${file} was saved by a newer Tailory, and this one can't read it. Update Tailory, then try again.`
    );
  }
  for (const step of SCHEMA_STEPS.slice(user_version)) db.exec(step);
  db.exec(`PRAGMA user_version = ${SCHEMA_STEPS.length}`);
};

/**
 * Opens the data folder's database for this process alone, creating or updating it first. The
 * lock lasts until the database is closed or the process ends, however it ends.
 */
export const openDatabase = (dataDir: string): Db => {
  prepareDataDir(dataDir);
  const file = databaseFile(dataDir);
  const db = new DatabaseSync(file, { timeout: LOCK_WAIT_MS });
  try {
    chmodSync(file, 0o600);
    // A confirmed write must survive a power cut. SQLite's default rollback journal with
    // synchronous=EXTRA syncs the journal, the data and the folder before a commit returns, and
    // fullfsync makes macOS empty the drive's cache too. A write-ahead log would sync less, but its
    // gain is readers beside a writer, which one process never has, and it keeps new writes in a
    // second file. In exclusive mode the lock this first transaction takes is never let go.
    db.exec(`
      PRAGMA locking_mode = EXCLUSIVE;
      PRAGMA synchronous = EXTRA;
      PRAGMA fullfsync = ON;
      BEGIN EXCLUSIVE;
    `);
    updateSchema(db, file);
    db.exec("COMMIT");
    return db;
  } catch (error) {
    db.close();
    if (!isBusy(error)) throw error;
    throw new DatabaseError(
      `Another Tailory is using ${dataDir}. Try again in a moment, or stop it first.`
    );
  }
};

/** Whether a running process, this one included, has the data folder's database open. */
export const isDatabaseOpen = (dataDir: string): boolean => {
  let db: Db | undefined;
  try {
    db = new DatabaseSync(databaseFile(dataDir), { readOnly: true });
    db.exec("PRAGMA schema_version");
    return false;
  } catch (error) {
    return isBusy(error);
  } finally {
    db?.close();
  }
};

/** Runs `work` as one transaction: all of its writes are saved, or none when it throws. */
export const transaction = <T>(db: Db, work: () => T): T => {
  db.exec("BEGIN");
  try {
    const result = work();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    // Some failures, such as a full disk, have already rolled it back.
    if (db.isTransaction) db.exec("ROLLBACK");
    throw error;
  }
};

/** The folders earlier builds kept their database in. */
const OLDER_DATA = ["database", "pglite"];

/**
 * What to tell the person when this folder holds an earlier build's data and Tailory is about to
 * start empty beside it. Null once `tailory.db` exists, so they are told once.
 */
export const olderDataNotice = (dataDir: string): string | null => {
  if (existsSync(databaseFile(dataDir))) return null;
  const older = OLDER_DATA.map((name) => path.join(dataDir, name)).filter((dir) => existsSync(dir));
  if (older.length === 0) return null;
  return `This Tailory starts empty: it can't read the data an earlier version saved. That data is still in ${older.join(" and ")}, unchanged.`;
};
