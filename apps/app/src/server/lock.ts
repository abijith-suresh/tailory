import { closeSync, openSync, readFileSync, statSync, unlinkSync, writeSync } from "node:fs";
import { hostname } from "node:os";

// PGlite doesn't stop two processes from opening the same data folder, and two writers would
// corrupt it. Each process that opens a folder first creates this lock file exclusively.
//
// Creating the file and writing its owner are two steps, so for a moment a new lock reads as
// empty. An unreadable lock only counts as stale once it is older than FRESH_LOCK_MS.
//
// Removing a stale lock is serialised: a process first creates `<lock>.recover` exclusively, then
// reads the lock again and deletes it only if it is still stale. Nobody else can delete the lock
// meanwhile, and nobody can create a new one while the stale file is there, so the file it
// deletes is the stale one. It never touches a lock whose owner is running.

/** How long an unreadable lock is taken for one still being written. */
export const FRESH_LOCK_MS = 10_000;

export type LockOwner = { pid: number; hostname: string; startedAt: string };

export type Lock = { path: string; release: () => void };

export class LockError extends Error {
  override name = "LockError";
}

/** The owner a lock file names, or null when it can't be read. */
export const readLockOwner = (lockPath: string): LockOwner | null => {
  try {
    const owner = JSON.parse(readFileSync(lockPath, "utf8")) as Partial<LockOwner>;
    return typeof owner.pid === "number" && typeof owner.hostname === "string"
      ? { pid: owner.pid, hostname: owner.hostname, startedAt: String(owner.startedAt ?? "") }
      : null;
  } catch {
    return null;
  }
};

const isRunning = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: the process exists but belongs to someone else.
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
};

/**
 * A lock file left by a process that is gone is stale. So is one naming this process's own pid,
 * left by an earlier process that had the same pid: this process can't have written it, because
 * it hasn't taken the lock yet. A lock from another machine (a shared
 * folder) can't be checked, so it counts as held.
 */
const isStale = (owner: LockOwner | null): boolean =>
  owner === null ||
  (owner.hostname === hostname() && (owner.pid === process.pid || !isRunning(owner.pid)));

/** The process that holds the lock at `lockPath` now, or null when nobody does. */
export const lockHolder = (lockPath: string): LockOwner | null => {
  const owner = readLockOwner(lockPath);
  return owner && !isStale(owner) ? owner : null;
};

const isFresh = (lockPath: string) => {
  try {
    return Date.now() - statSync(lockPath).mtimeMs < FRESH_LOCK_MS;
  } catch {
    return false;
  }
};

/** The file that serialises stale-lock recovery for `lockPath`. */
export const recoveryFile = (lockPath: string) => `${lockPath}.recover`;

/** Writes `owner` to a new file at `file`, or throws EEXIST if there is one. */
const create = (file: string, owner: LockOwner) => {
  const fd = openSync(file, "wx");
  try {
    writeSync(fd, `${JSON.stringify(owner)}\n`);
  } finally {
    closeSync(fd);
  }
};

/**
 * Deletes the lock at `lockPath` if, read again while this process alone may recover it, it is
 * still stale. Throws a LockError when another process holds or is taking the lock, or is
 * recovering it.
 */
const recoverStaleLock = (lockPath: string, folder: string, owner: LockOwner) => {
  const recovery = recoveryFile(lockPath);
  try {
    create(recovery, owner);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    const recovering = readLockOwner(recovery);
    if (recovering === null ? isFresh(recovery) : !isStale(recovering)) {
      throw new LockError(`Another Tailory is starting in ${folder}. Try again in a moment.`);
    }
    // Left by a process that stopped while recovering. Deleting it here could race another
    // process doing the same, so the person decides.
    throw new LockError(
      `A Tailory stopped while starting in ${folder}. If no Tailory is running, delete ${recovery}.`
    );
  }
  try {
    const holder = readLockOwner(lockPath);
    if (holder && !isStale(holder)) throw heldError(holder, lockPath, folder);
    if (!holder && isFresh(lockPath)) {
      throw new LockError(`Another Tailory is starting in ${folder}. Try again in a moment.`);
    }
    try {
      unlinkSync(lockPath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  } finally {
    unlinkSync(recovery);
  }
};

const heldError = (holder: LockOwner, lockPath: string, folder: string) =>
  new LockError(
    `Another Tailory (${describe(holder)}) is using ${folder}. Stop it first. If no Tailory is running, delete ${lockPath}.`
  );

const describe = (owner: LockOwner) =>
  `process ${owner.pid} on ${owner.hostname}${owner.startedAt ? `, started ${owner.startedAt}` : ""}`;

/** Takes the lock at `lockPath` or throws a LockError naming the process that holds it. */
export const acquireLock = (lockPath: string, folder: string): Lock => {
  const owner: LockOwner = {
    pid: process.pid,
    hostname: hostname(),
    startedAt: new Date().toISOString(),
  };
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      create(lockPath, owner);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const holder = readLockOwner(lockPath);
      if (holder && !isStale(holder)) throw heldError(holder, lockPath, folder);
      if (!holder && isFresh(lockPath)) {
        throw new LockError(`Another Tailory is starting in ${folder}. Try again in a moment.`);
      }
      recoverStaleLock(lockPath, folder, owner);
      continue;
    }
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      // Only remove the file if it is still ours.
      if (readLockOwner(lockPath)?.pid === owner.pid) unlinkSync(lockPath);
    };
    process.once("exit", release);
    return {
      path: lockPath,
      release: () => {
        process.off("exit", release);
        release();
      },
    };
  }
  throw new LockError(`Could not take the lock ${lockPath}; another process keeps recreating it.`);
};
