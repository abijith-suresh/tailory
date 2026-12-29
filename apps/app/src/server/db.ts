import { chmodSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

import { HOST } from "../protocol.ts";
import { databaseFile, explainFolderError, Problem, prepareDataDir } from "../shared/runtime.ts";
import { keepSentResumes } from "./data/sent.ts";

// One person's data in one SQLite file: a single profile, their applications, and the change log.

export type Db = DatabaseSync;

/** Another process has the data folder's database open. */
export class DataInUse extends Problem {}

/**
 * The schema, as the steps that build it. `user_version` in the file counts the steps it has had.
 * To change the schema, add a step; never edit one that has shipped.
 *
 * Times are ISO strings in UTC, so they sort as text. Documents (`resume`, `data`, `pending`
 * and `before`) are JSON. In `change`, `seq` orders changes exactly, since
 * several can share a millisecond.
 */
const SCHEMA_STEPS: (string | ((db: Db) => void))[] = [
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
  // What waits for review is the difference between a document and the version the person accepted,
  // kept beside it in `pending`, instead of a state on each change. The log starts again, since it
  // is written differently.
  `
  ALTER TABLE profile ADD COLUMN pending TEXT;
  ALTER TABLE application ADD COLUMN pending TEXT;

  DROP TABLE change;
  CREATE TABLE change (
    seq INTEGER PRIMARY KEY,
    id TEXT NOT NULL UNIQUE,
    targetKind TEXT NOT NULL,
    targetId TEXT NOT NULL,
    actorKind TEXT NOT NULL,
    actorClient TEXT,
    summary TEXT NOT NULL,
    createdAt TEXT NOT NULL,
    before TEXT
  ) STRICT;

  CREATE INDEX change_target ON change (targetKind, targetId, seq);
  `,
  // What the last restore replaced, as an export, so it can be undone. `restored` identifies what
  // that restore put there.
  `
  CREATE TABLE replaced (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    data TEXT NOT NULL,
    restored TEXT
  ) STRICT;
  `,
  // An application past drafting has the resume it was sent with in its `data`.
  keepSentResumes,
  // An application can have a next step in its `data`. Without one it reads as none, so nothing is
  // written here; an older Tailory would drop the step, so it may not open the data any more.
  "",
];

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
export const explainDataError = (error: unknown, dataDir: string): Problem | null => {
  if (error instanceof Problem) return error;
  const code = sqliteCode(error) ?? 0;
  if (code === BUSY) {
    return new DataInUse(
      "busy",
      `Another Tailory is using ${dataDir}.`,
      `Try again in a moment, or run \`tailory server stop\` first. If you run this in a sandbox, it may be blocking connections to ${HOST}: allow them.`
    );
  }
  if (DAMAGED.includes(code)) {
    return new Problem(
      "damaged",
      `Tailory can't read ${databaseFile(dataDir)}: the file is damaged. It was left as it is.`,
      "Put a copy from a backup in its place, or move it out of the folder to start empty."
    );
  }
  if (code === FULL) return explainFolderError({ code: "ENOSPC" }, dataDir);
  if (NOT_ALLOWED.includes(code)) return explainFolderError({ code: "EACCES" }, dataDir);
  return explainFolderError(error, dataDir);
};

const updateSchema = (db: Db, file: string) => {
  const { user_version } = db.prepare("PRAGMA user_version").get() as { user_version: number };
  if (user_version > SCHEMA_STEPS.length) {
    throw new Problem(
      "newer-data",
      `${file} was saved by a newer Tailory, and this one can't read it.`,
      "Run `npm install -g tailory@dev` to update Tailory, then try again."
    );
  }
  // Nothing to write, so data on a full disk can still be read.
  if (user_version === SCHEMA_STEPS.length) return;
  for (const step of SCHEMA_STEPS.slice(user_version)) {
    if (typeof step === "string") db.exec(step);
    else step(db);
  }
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
    db = new DatabaseSync(file);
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
