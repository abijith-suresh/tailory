import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import type { PgliteDatabase } from "drizzle-orm/pglite";

import { acquireLock } from "../lock";
import * as schema from "./schema";

export type Db = PgliteDatabase<typeof schema>;

export type Database = {
  db: Db;
  close: () => Promise<void>;
};

/** Where PGlite keeps its files inside the data folder. */
export const databaseFolder = (dataDir: string) => path.join(dataDir, "database");

/** The lock file that keeps a second process out of the data folder. */
export const lockFile = (dataDir: string) => path.join(dataDir, "tailory.lock");

// Migrations ship in the package's drizzle/ folder. Walk up from this module so the source tree
// (src/server/db) and the build (dist/server, or a chunk below it) both find it.
const findMigrations = (): string => {
  let dir = import.meta.dirname;
  for (let depth = 0; depth < 6; depth++) {
    const candidate = path.join(dir, "drizzle");
    if (existsSync(path.join(candidate, "meta", "_journal.json"))) return candidate;
    dir = path.dirname(dir);
  }
  throw new Error(
    `Tailory's database migrations are missing (searched up from ${import.meta.dirname})`
  );
};

/**
 * Opens the PGlite database in the data folder, taking the folder's lock first, and applies
 * pending migrations before returning. Closing it frees the lock.
 */
export const openDatabase = async (
  dataDir: string,
  options: { migrationsFolder?: string } = {}
): Promise<Database> => {
  const migrationsFolder = options.migrationsFolder ?? findMigrations();
  const folder = databaseFolder(dataDir);
  mkdirSync(folder, { recursive: true });
  const lock = acquireLock(lockFile(dataDir), dataDir);
  try {
    const { PGlite } = await import("@electric-sql/pglite");
    const { drizzle } = await import("drizzle-orm/pglite");
    const { migrate } = await import("drizzle-orm/pglite/migrator");
    const client = await PGlite.create(folder);
    const db = drizzle(client, { schema });
    try {
      await migrate(db, { migrationsFolder });
    } catch (error) {
      await client.close();
      throw error;
    }
    return {
      db,
      close: async () => {
        try {
          await client.close();
        } finally {
          lock.release();
        }
      },
    };
  } catch (error) {
    lock.release();
    throw error;
  }
};

export { schema };
