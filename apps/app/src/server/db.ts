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
 * Times are ISO strings in UTC, so they sort as text. Documents (`resume`, `data`, `accepted`, and
 * those before and after a change) are JSON. In `change`, `seq` orders changes exactly, since
 * several can share a millisecond.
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
  // What waits for review is the difference between a document and the `accepted` version beside
  // it, instead of a state on each change. The log starts again, since it is written differently.
  `
  ALTER TABLE profile ADD COLUMN accepted TEXT;
  ALTER TABLE application ADD COLUMN accepted TEXT;

  DROP TABLE change;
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
    before TEXT,
    after TEXT,
    acceptedBefore TEXT,
    acceptedAfter TEXT
  ) STRICT;

  CREATE INDEX change_target ON change (targetKind, targetId, seq);
  `,
];

/** How long to wait for another Tailory to let go, which a command does within a moment. */
const LOCK_WAIT_MS = 2_000;

// SQLite's result codes: https://www.sqlite.org/rescode.html
const BUSY = 5;
const DAMAGED = [11, 26];
const FULL = 13;
const NOT_ALLOWED = [3, 8, 14];

/** SQLite's result code for an error, without its extended part. Undefined for other errors. */
const sqliteCode = (error: unknown) => {
  const { errcode } = error as { errcode?: number };
  return errcode === undefined ? undefined : errcode & 0xff;
};

/**
 * What to tell the person about an error from the data folder or its database, or null when it is
 * something else.
 */
export const explainDataError = (error: unknown, dataDir: string): DatabaseError | null => {
  if (error instanceof DatabaseError) return error;
  const sqlite = sqliteCode(error) ?? 0;
  const system = (error as NodeJS.ErrnoException).code ?? "";
  if (sqlite === BUSY) {
    return new DatabaseError(
      `Another Tailory is using ${dataDir}. Try again in a moment, or stop it first.`
    );
  }
  if (DAMAGED.includes(sqlite)) {
    return new DatabaseError(
      `Tailory can't read ${databaseFile(dataDir)}: the file is damaged. It was left as it is. Put a copy from a backup in its place, or move it out of the folder to start empty.`
    );
  }
  if (sqlite === FULL || system === "ENOSPC") {
    return new DatabaseError(
      `The disk is full, so Tailory can't save to ${dataDir}. Free some space, then try again.`
    );
  }
  if (NOT_ALLOWED.includes(sqlite) || ["EACCES", "EPERM", "EROFS"].includes(system)) {
    return new DatabaseError(
      `Tailory isn't allowed to write to ${dataDir}. Check that the folder and the files in it belong to your account and aren't read-only.`
    );
  }
  return null;
};

const updateSchema = (db: Db, file: string) => {
  const { user_version } = db.prepare("PRAGMA user_version").get() as { user_version: number };
  if (user_version > SCHEMA_STEPS.length) {
    throw new DatabaseError(
      `${file} was saved by a newer Tailory, and this one can't read it. Update Tailory, then try again.`
    );
  }
  // Nothing to write, so data on a full disk can still be read.
  if (user_version === SCHEMA_STEPS.length) return;
  for (const step of SCHEMA_STEPS.slice(user_version)) db.exec(step);
  db.exec(`PRAGMA user_version = ${SCHEMA_STEPS.length}`);
};

/**
 * Opens the data folder's database for this process alone, creating or updating it first. The
 * lock lasts until the database is closed or the process ends, however it ends.
 */
export const openDatabase = (dataDir: string): Db => {
  const file = databaseFile(dataDir);
  let db: Db | undefined;
  try {
    prepareDataDir(dataDir);
    db = new DatabaseSync(file, { timeout: LOCK_WAIT_MS });
    chmodSync(file, 0o600);
    // A confirmed write must survive a power cut. With synchronous=FULL a commit returns once the
    // journal, the database and the emptied journal are each synced, and fullfsync makes macOS
    // empty the drive's cache too. TRUNCATE because in exclusive mode SQLite otherwise keeps the
    // journal's old content, and erased text with it. A write-ahead log would sync less, but its
    // gain is readers beside a writer, which one process never has, and it keeps new writes in a
    // second file.
    // Exclusive mode never lets go of the lock this first transaction takes. It comes on only once
    // that lock is held: a process still waiting for it would keep its read lock, and two that
    // start together would block each other.
    db.exec(`
      PRAGMA journal_mode = TRUNCATE;
      PRAGMA synchronous = FULL;
      PRAGMA fullfsync = ON;
      BEGIN EXCLUSIVE;
      PRAGMA locking_mode = EXCLUSIVE;
    `);
    updateSchema(db, file);
    db.exec("COMMIT");
    return db;
  } catch (error) {
    db?.close();
    throw explainDataError(error, dataDir) ?? error;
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
    return sqliteCode(error) === BUSY;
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
