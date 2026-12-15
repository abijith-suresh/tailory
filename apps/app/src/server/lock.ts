import {
  closeSync,
  linkSync,
  openSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import { hostname } from "node:os";

// PGlite doesn't stop two processes from opening the same data folder, and two writers would
// corrupt it. Each process that opens a folder first creates this lock file exclusively.
//
// Creating the file and writing its owner are two steps, so for a moment a new lock reads as
// empty. An unreadable lock only counts as stale once it is older than FRESH_LOCK_MS. Two
// processes may both find the same stale lock, as when `tailory ui` runs twice after a crash, so
// each claims it by renaming it away and checks it took the lock it judged stale before deleting
// it. Otherwise one could delete the lock the other has just taken.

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

const sameOwner = (a: LockOwner | null, b: LockOwner | null) =>
  a === b ||
  (a !== null &&
    b !== null &&
    a.pid === b.pid &&
    a.hostname === b.hostname &&
    a.startedAt === b.startedAt);

/**
 * Removes the stale lock at `lockPath`, which named `stale` when read. Throws a LockError when
 * the file there now is another process's new lock, and puts that lock back.
 */
export const removeStaleLock = (lockPath: string, stale: LockOwner | null, folder: string) => {
  const claimed = `${lockPath}.${process.pid}.stale`;
  try {
    renameSync(lockPath, claimed);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  const taken = readLockOwner(claimed);
  if (!sameOwner(taken, stale)) {
    try {
      linkSync(claimed, lockPath);
    } catch {}
    unlinkSync(claimed);
    throw new LockError(`Another Tailory is starting in ${folder}. Try again in a moment.`);
  }
  unlinkSync(claimed);
};

const describe = (owner: LockOwner) =>
  `process ${owner.pid} on ${owner.hostname}${owner.startedAt ? `, started ${owner.startedAt}` : ""}`;

/** Takes the lock at `lockPath` or throws a LockError naming the process that holds it. */
export const acquireLock = (lockPath: string, folder: string): Lock => {
  const owner: LockOwner = {
    pid: process.pid,
    hostname: hostname(),
    startedAt: new Date().toISOString(),
  };
  for (let attempt = 0; attempt < 2; attempt++) {
    let fd: number;
    try {
      fd = openSync(lockPath, "wx");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const holder = readLockOwner(lockPath);
      if (holder && !isStale(holder)) {
        throw new LockError(
          `Another Tailory (${describe(holder)}) is using ${folder}. Stop it first. If no Tailory is running, delete ${lockPath}.`
        );
      }
      if (!holder && isFresh(lockPath)) {
        throw new LockError(`Another Tailory is starting in ${folder}. Try again in a moment.`);
      }
      removeStaleLock(lockPath, holder, folder);
      continue;
    }
    try {
      writeSync(fd, `${JSON.stringify(owner)}\n`);
    } finally {
      closeSync(fd);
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
