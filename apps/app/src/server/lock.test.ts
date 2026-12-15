import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { acquireLock, FRESH_LOCK_MS, LockError, recoveryFile } from "./lock";

const LOCK_MODULE = new URL("./lock.ts", import.meta.url).href;

let dir: string;
let lockPath: string;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "tailory-lock-"));
  lockPath = path.join(dir, "tailory.lock");
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

const writeOwner = (owner: object) => writeFileSync(lockPath, JSON.stringify(owner));

/** A pid that is no longer running: a child that has already exited. */
const deadPid = () =>
  new Promise<number>((resolve) => {
    const child = spawn(process.execPath, ["-e", ""]);
    child.on("exit", () => resolve(child.pid as number));
  });

describe("acquireLock", () => {
  it("writes the owner, and release removes the file", () => {
    const lock = acquireLock(lockPath, dir);
    expect(JSON.parse(readFileSync(lockPath, "utf8"))).toMatchObject({
      pid: process.pid,
      hostname: hostname(),
    });
    lock.release();
    expect(existsSync(lockPath)).toBe(false);
    lock.release(); // a second release is a no-op
  });

  it("refuses a lock held by a running process and names it", () => {
    writeOwner({ pid: process.ppid, hostname: hostname(), startedAt: "2026-11-25T10:00:00.000Z" });
    expect(() => acquireLock(lockPath, "/data/pglite")).toThrow(LockError);
    expect(() => acquireLock(lockPath, "/data/pglite")).toThrow(
      `Another Tailory (process ${process.ppid} on ${hostname()}, started 2026-11-25T10:00:00.000Z) is using /data/pglite`
    );
  });

  it("refuses a second lock in the same folder until the first is released", () => {
    // The same process can't open the folder twice either; that's what the owner check is for.
    const first = acquireLock(lockPath, dir);
    writeOwner({ pid: process.ppid, hostname: hostname() });
    expect(() => acquireLock(lockPath, dir)).toThrow(LockError);
    first.release();
    // release() leaves a lock that isn't ours alone.
    expect(existsSync(lockPath)).toBe(true);
  });

  it("treats a lock from another machine as held", () => {
    writeOwner({ pid: process.pid, hostname: "some-other-host" });
    expect(() => acquireLock(lockPath, dir)).toThrow(/process \d+ on some-other-host/);
  });

  it("replaces a lock left by a process that has exited", async () => {
    writeOwner({ pid: await deadPid(), hostname: hostname() });
    const lock = acquireLock(lockPath, dir);
    expect(JSON.parse(readFileSync(lockPath, "utf8")).pid).toBe(process.pid);
    lock.release();
  });

  it("replaces a lock naming this process, as after a container restart", () => {
    writeOwner({ pid: process.pid, hostname: hostname() });
    acquireLock(lockPath, dir).release();
  });

  it("replaces an unreadable lock file once it is no longer new", () => {
    writeFileSync(lockPath, "not json");
    const old = (Date.now() - FRESH_LOCK_MS - 1_000) / 1000;
    utimesSync(lockPath, old, old);
    acquireLock(lockPath, dir).release();
  });

  it("leaves a new, still empty lock to the process writing it", () => {
    // Another process has created the file and not yet written its owner.
    writeFileSync(lockPath, "");
    expect(() => acquireLock(lockPath, dir)).toThrow(/Another Tailory is starting/);
    expect(readFileSync(lockPath, "utf8")).toBe("");
  });

  it("leaves a stale lock alone while another process is recovering it", async () => {
    const stale = { pid: await deadPid(), hostname: hostname(), startedAt: "" };
    writeOwner(stale);
    writeFileSync(
      recoveryFile(lockPath),
      JSON.stringify({ pid: process.ppid, hostname: hostname() })
    );
    expect(() => acquireLock(lockPath, dir)).toThrow(/Another Tailory is starting/);
    expect(JSON.parse(readFileSync(lockPath, "utf8"))).toEqual(stale);
  });

  it("asks the person to delete a recovery file left by a process that stopped", async () => {
    writeOwner({ pid: await deadPid(), hostname: hostname() });
    writeFileSync(
      recoveryFile(lockPath),
      JSON.stringify({ pid: await deadPid(), hostname: hostname() })
    );
    expect(() => acquireLock(lockPath, dir)).toThrow(recoveryFile(lockPath));
  });

  it("recovers a stale lock and leaves no recovery file", async () => {
    writeOwner({ pid: await deadPid(), hostname: hostname() });
    const lock = acquireLock(lockPath, dir);
    expect(existsSync(recoveryFile(lockPath))).toBe(false);
    lock.release();
  });

  it("gives an old unreadable lock to one of several processes recovering it at once", async () => {
    writeFileSync(lockPath, "");
    const old = (Date.now() - FRESH_LOCK_MS - 1_000) / 1000;
    utimesSync(lockPath, old, old);
    const log = path.join(dir, "held.log");
    // Each process takes the lock if it can, holds it a moment, and says when it held it.
    const script = `
      import { appendFileSync } from "node:fs";
      const { acquireLock } = await import(${JSON.stringify(LOCK_MODULE)});
      try {
        const lock = acquireLock(${JSON.stringify(lockPath)}, "test");
        appendFileSync(${JSON.stringify(log)}, "take " + process.pid + "\\n");
        await new Promise((resolve) => setTimeout(resolve, 300));
        appendFileSync(${JSON.stringify(log)}, "free " + process.pid + "\\n");
        lock.release();
      } catch (error) {
        if (error.name !== "LockError") throw error;
      }
    `;
    const codes = await Promise.all(
      Array.from(
        { length: 6 },
        () =>
          new Promise<number | null>((resolve) => {
            const child = spawn(process.execPath, ["--input-type=module", "-e", script], {
              stdio: "inherit",
            });
            child.on("exit", resolve);
          })
      )
    );
    expect(codes).toEqual([0, 0, 0, 0, 0, 0]);
    const events = readFileSync(log, "utf8").trim().split("\n");
    expect(events.length).toBeGreaterThan(0);
    // Never two holders at once: every take is followed by its own free.
    for (let index = 0; index < events.length; index += 2) {
      const pid = events[index]?.split(" ")[1];
      expect([events[index], events[index + 1]]).toEqual([`take ${pid}`, `free ${pid}`]);
    }
  });

  it("reports other filesystem errors as they are", () => {
    expect(() => acquireLock(path.join(dir, "missing", "tailory.lock"), dir)).toThrow(/ENOENT/);
  });
});
