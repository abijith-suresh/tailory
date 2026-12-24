import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { chmodSync, mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  DatabaseError,
  databaseFile,
  explainDataError,
  isDatabaseOpen,
  openDatabase,
  transaction,
} from "./db";

const DB_MODULE = new URL("./db.ts", import.meta.url).href;

let dataDir: string;
let child: ChildProcess | undefined;

beforeEach(() => {
  dataDir = mkdtempSync(path.join(tmpdir(), "tailory-db-"));
});

afterEach(async () => {
  await kill();
  rmSync(dataDir, { recursive: true, force: true });
});

/** Ends the other process the hard way: no handler of its runs. */
const kill = async () => {
  if (!child) return;
  const exited = once(child, "exit");
  child.kill("SIGKILL");
  await exited;
  child = undefined;
};

/** Runs `script` in another process with the data folder open as `db`. Returns its output lines. */
const inAnotherProcess = (script: string) => {
  const open = `
    const { openDatabase, transaction } = await import(${JSON.stringify(DB_MODULE)});
    const db = openDatabase(${JSON.stringify(dataDir)});
    ${script}`;
  child = spawn(process.execPath, ["--input-type=module", "-e", open], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  return createInterface({ input: child.stdout as NonNullable<ChildProcess["stdout"]> })[
    Symbol.asyncIterator
  ]();
};

const HOLD = `console.log("open"); setInterval(() => {}, 1_000);`;

describe("openDatabase", () => {
  it("lets one process at a time have the data, and the next in once that one is gone", async () => {
    // With the schema in place already, so opening it writes nothing.
    openDatabase(dataDir).close();
    const lines = inAnotherProcess(HOLD);
    expect((await lines.next()).value).toBe("open");
    expect(isDatabaseOpen(dataDir)).toBe(true);
    expect(() => openDatabase(dataDir)).toThrow(
      expect.objectContaining({
        name: "DatabaseError",
        message: expect.stringContaining(`Another Tailory is using ${dataDir}`),
      })
    );

    await kill();
    expect(isDatabaseOpen(dataDir)).toBe(false);
    openDatabase(dataDir).close();
  });

  it("lets the process ahead of it finish while it waits, so two at once never block each other", async () => {
    openDatabase(dataDir).close();
    const ahead = new DatabaseSync(databaseFile(dataDir), { timeout: 1_000 });
    ahead.exec("BEGIN IMMEDIATE; CREATE TABLE ahead (id)");

    const lines = inAnotherProcess(HOLD);
    await delay(500);
    ahead.exec("COMMIT");
    ahead.close();
    expect((await lines.next()).value).toBe("open");
  });

  it("loses no confirmed write, and keeps none by half, when killed while writing", async () => {
    const lines = inAnotherProcess(`
      const profile = db.prepare("INSERT OR REPLACE INTO profile (id, updatedAt, resume) VALUES (1, ?, ?)");
      const change = db.prepare(
        "INSERT INTO change (id, targetKind, targetId, actorKind, summary, createdAt) " +
          "VALUES (?, 'profile', 'profile', 'user', '', '')"
      );
      for (let count = 1; ; count++) {
        transaction(db, () => {
          profile.run(String(count), "x".repeat(200_000));
          change.run(String(count));
        });
        console.log(count);
      }`);
    let confirmed = 0;
    while (confirmed < 25) confirmed = Number((await lines.next()).value);
    await kill();
    for (let line = await lines.next(); !line.done; line = await lines.next()) {
      confirmed = Number(line.value);
    }

    const db = openDatabase(dataDir);
    const { changes } = db.prepare("SELECT count(*) AS changes FROM change").get() as {
      changes: number;
    };
    const { updatedAt } = db.prepare("SELECT updatedAt FROM profile").get() as {
      updatedAt: string;
    };
    db.close();
    // The last write may have been saved without the time to say so.
    expect(changes - confirmed).toBeOneOf([0, 1]);
    expect(Number(updatedAt)).toBe(changes);
  });

  it("refuses data a newer Tailory saved, and leaves it as it is", () => {
    openDatabase(dataDir).close();
    const newer = new DatabaseSync(databaseFile(dataDir));
    newer.exec("PRAGMA user_version = 99");
    newer.close();

    expect(() => openDatabase(dataDir)).toThrow(DatabaseError);
    expect(() => openDatabase(dataDir)).toThrow("newer Tailory");
    const db = new DatabaseSync(databaseFile(dataDir));
    expect(db.prepare("PRAGMA user_version").get()).toEqual({ user_version: 99 });
    db.close();
  });

  it("says so when the disk is full, and saves nothing of that write", () => {
    const db = openDatabase(dataDir);
    // As small as the database already is, so SQLite fails the way it does on a full disk.
    db.exec("PRAGMA max_page_count = 1");
    let failed: unknown;
    try {
      transaction(db, () =>
        db
          .prepare("INSERT INTO profile (id, updatedAt, resume) VALUES (1, '', ?)")
          .run("x".repeat(1e5))
      );
    } catch (error) {
      failed = error;
    }
    expect(explainDataError(failed, dataDir)?.message).toContain("The disk is full");
    const full = Object.assign(new Error("write"), { code: "ENOSPC" });
    expect(explainDataError(full, dataDir)?.message).toContain("The disk is full");
    expect(explainDataError(new Error("anything else"), dataDir)).toBeNull();
    expect(db.prepare("SELECT * FROM profile").all()).toEqual([]);
    db.close();
  });

  it.skipIf(process.platform === "win32")("keeps other accounts out of the data folder", () => {
    chmodSync(dataDir, 0o775);
    const db = openDatabase(dataDir);
    // A write, so the journal beside the database is there too.
    db.exec("INSERT INTO profile (id, updatedAt, resume) VALUES (1, '', '{}')");
    const mode = (file: string) => statSync(file).mode & 0o777;
    expect(mode(dataDir)).toBe(0o700);
    db.close();
    const files = readdirSync(dataDir);
    expect(files).toEqual(["tailory.db", "tailory.db-journal"]);
    for (const file of files) expect(mode(path.join(dataDir, file)), file).toBe(0o600);
  });
});
