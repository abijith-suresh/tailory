import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { LockError } from "../lock";
import { databaseFolder, lockFile, openDatabase, schema } from ".";

let dataDir: string;

beforeEach(() => {
  dataDir = mkdtempSync(path.join(tmpdir(), "tailory-db-"));
});

afterEach(() => rmSync(dataDir, { recursive: true, force: true }));

describe("openDatabase", () => {
  it("creates the database in the data folder, migrates it, and keeps what was written", async () => {
    const first = await openDatabase(dataDir);
    expect(existsSync(databaseFolder(dataDir))).toBe(true);
    await first.db.insert(schema.profile).values({
      resume: { basics: { name: "Ada" } } as never,
      updatedAt: new Date(),
    });
    await first.close();

    const second = await openDatabase(dataDir);
    try {
      const rows = await second.db.select().from(schema.profile);
      expect(rows.map((row) => row.resume.basics.name)).toEqual(["Ada"]);
    } finally {
      await second.close();
    }
  });

  it("keeps one profile row", async () => {
    const database = await openDatabase(dataDir);
    try {
      const row = { id: 2, resume: {} as never, updatedAt: new Date() };
      await expect(database.db.insert(schema.profile).values(row)).rejects.toThrow();
    } finally {
      await database.close();
    }
  });

  it("holds the lock while open and frees it on close", async () => {
    const database = await openDatabase(dataDir);
    expect(existsSync(lockFile(dataDir))).toBe(true);
    await database.close();
    expect(existsSync(lockFile(dataDir))).toBe(false);
  });

  it("frees the lock when migrations fail", async () => {
    await expect(
      openDatabase(dataDir, { migrationsFolder: path.join(dataDir, "missing") })
    ).rejects.toThrow();
    expect(existsSync(lockFile(dataDir))).toBe(false);
  });

  it("refuses a folder another process holds", async () => {
    writeFileSync(lockFile(dataDir), JSON.stringify({ pid: process.ppid, hostname: hostname() }));
    await expect(openDatabase(dataDir)).rejects.toBeInstanceOf(LockError);
  });
});
