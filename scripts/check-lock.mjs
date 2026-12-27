import { spawn, spawnSync } from "node:child_process";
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

const windows = process.platform === "win32";
const args = [npm_execpath, "run", ...process.argv.slice(2)];
const skip = enabled(CI) || enabled(TAILORY_NO_TEST_LOCK);
// Keep nested npm scripts in the outer check's process group.
process.env.TAILORY_NO_TEST_LOCK = "1";
if (skip && !windows) process.execve(process.execPath, [process.execPath, ...args], process.env);

// npm can kill just the shell that launched us, even while we're waiting for the lock.
const parent = process.ppid;
if (!windows) {
  setInterval(() => {
    if (process.ppid !== parent) process.kill(process.pid, "SIGTERM");
  }, 500).unref();
}

const lock = skip ? undefined : await acquire();
const child = spawn(process.execPath, args, {
  stdio: "inherit",
  detached: !windows,
});

function signalGroup(signal) {
  try {
    return process.kill(-child.pid, signal);
  } catch (error) {
    if (error.code !== "ESRCH") throw error;
    return false;
  }
}

async function stopTree(signal) {
  if (windows) {
    spawnSync("taskkill", ["/pid", String(child.pid), "/t", "/f"], { stdio: "ignore" });
    return;
  }
  // npm can exit before its workers have finished cleaning up.
  if (!signalGroup(signal)) return;
  for (let i = 0; i < 40; i++) {
    await delay(50);
    if (!signalGroup(0)) return;
  }
  signalGroup("SIGKILL");
}

let interrupted;
let stopping;
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.on(signal, () => {
    if (interrupted || !child.pid) return;
    interrupted = signal;
    stopping = stopTree(signal);
  });
}
const [code, signal] = await once(child, "exit");
await stopping;
lock?.close();
const cause = interrupted ?? signal;
process.exitCode = cause ? 128 + constants.signals[cause] : code;
