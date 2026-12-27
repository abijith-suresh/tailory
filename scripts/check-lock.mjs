import { spawn } from "node:child_process";
import { once } from "node:events";
import { constants, tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const { CI, TAILORY_NO_TEST_LOCK, npm_execpath } = process.env;
const enabled = (value) => value && !/^(0|false)$/i.test(value);

// A SQLite write lock works across checkouts and the OS releases it on exit.
async function acquire() {
  const { DatabaseSync } = await import("node:sqlite");
  const file = join(tmpdir(), `tailory-check-${process.getuid?.() ?? "user"}.sqlite`);
  const db = new DatabaseSync(file);
  let waiting = false;
  for (;;) {
    try {
      db.exec("BEGIN IMMEDIATE");
      return db;
    } catch (error) {
      if (error.errcode !== 5) throw error; // SQLITE_BUSY
      if (!waiting) process.stderr.write("Waiting for another local Tailory check to finish…\n");
      waiting = true;
      await delay(500);
    }
  }
}

const lock = enabled(CI) || enabled(TAILORY_NO_TEST_LOCK) ? undefined : await acquire();
// Nested npm commands share the outer check's lock.
const child = spawn(process.execPath, [npm_execpath, "run", ...process.argv.slice(2)], {
  stdio: "inherit",
  env: { ...process.env, TAILORY_NO_TEST_LOCK: "1" },
});
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => child.kill(signal));
}
const [code, signal] = await once(child, "exit");
lock?.close();
process.exitCode = code ?? 128 + constants.signals[signal];
