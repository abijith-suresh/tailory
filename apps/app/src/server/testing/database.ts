import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { onTestFinished } from "vitest";

import { type Db, openDatabase } from "../db";

/** An empty database in a folder of its own, for the test that is running. */
export const freshDatabase = (): Db => {
  const dataDir = mkdtempSync(path.join(tmpdir(), "tailory-data-"));
  const db = openDatabase(dataDir);
  onTestFinished(() => {
    if (db.isOpen) db.close();
    rmSync(dataDir, { recursive: true, force: true });
  });
  return db;
};
