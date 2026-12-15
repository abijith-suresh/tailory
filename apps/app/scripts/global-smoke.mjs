// Installs the packed app with `npm install -g` into a temporary prefix and checks the installed
// bin the way a person uses it: --version, the bundled skill, `tailory ui`, `tailory stop`, and
// `tailory skill status --json`. The data folder must stay under the test folder, never inside
// the package directory. No real registry update is run: `tailory update` itself is covered by
// unit tests with a stubbed npm.
//
//   node apps/app/scripts/global-smoke.mjs

import { execFile, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import { pack } from "./pack.mjs";

const windows = process.platform === "win32";

const check = (condition, message) => {
  if (!condition) throw new Error(`Global smoke test failed: ${message}`);
};

const work = mkdtempSync(path.join(tmpdir(), "tailory-global-"));
const prefix = path.join(work, "prefix");
const home = path.join(work, "home");
mkdirSync(home, { recursive: true });
const env = {
  ...process.env,
  HOME: home,
  USERPROFILE: home,
  XDG_DATA_HOME: path.join(work, "xdg"),
  LOCALAPPDATA: path.join(work, "local"),
  npm_config_cache: path.join(work, "npm-cache"),
  npm_config_prefix: prefix,
};
delete env.PORT;
delete env.npm_command;

const pkgDir = windows
  ? path.join(prefix, "node_modules", "tailory")
  : path.join(prefix, "lib", "node_modules", "tailory");
const shim = windows ? path.join(prefix, "tailory.cmd") : path.join(prefix, "bin", "tailory");

/** Runs the global bin shim to the end and returns what it printed. */
const tailory = (args) =>
  new Promise((resolve) => {
    execFile(
      shim,
      args,
      { env, encoding: "utf8", timeout: 90_000, shell: windows },
      (error, stdout, stderr) =>
        resolve({
          code: error ? (typeof error.code === "number" ? error.code : -1) : 0,
          stdout,
          stderr,
        })
    );
  });

const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};

let dataDir;
try {
  const tarball = pack();
  execFileSync(
    "npm",
    ["install", "-g", "--no-audit", "--no-fund", "--prefix", prefix, tarball.file],
    { env, stdio: ["ignore", "ignore", "inherit"], shell: windows }
  );

  check(existsSync(path.join(pkgDir, "bin", "tailory.mjs")), "the package has no bin");
  check(existsSync(path.join(pkgDir, "dist", "server", "main.js")), "the package has no dist");
  check(existsSync(path.join(pkgDir, "drizzle")), "the package has no drizzle migrations");
  check(
    existsSync(path.join(pkgDir, "skills", "tailory", "SKILL.md")),
    "the package has no bundled skill"
  );
  check(existsSync(shim), `npm made no global bin shim at ${shim}`);

  const version = await tailory(["--version"]);
  check(version.code === 0, `tailory --version exited with ${version.code}: ${version.stderr}`);
  check(version.stdout.trim().length > 0, "tailory --version printed nothing");

  const status = await tailory(["skill", "status", "--json"]);
  check(status.code === 0, `tailory skill status exited with ${status.code}: ${status.stderr}`);
  const statusJson = JSON.parse(status.stdout);
  check(statusJson.installed === false, "a fresh global install already has the skill");
  check(statusJson.cliVersion === version.stdout.trim(), "status CLI version disagrees");
  check(statusJson.preference === null, "a fresh global install already has a preference");

  const started = await tailory(["ui", "--port", "0"]);
  check(started.code === 0, `tailory ui exited with ${started.code}: ${started.stderr}`);
  dataDir = started.stdout.match(/^Data: (.+)$/m)?.[1]?.trim();
  check(dataDir?.startsWith(work), `the data folder ${dataDir} is outside the test folder`);
  check(
    !path.resolve(dataDir).startsWith(path.resolve(pkgDir)),
    "the data folder is inside the package directory"
  );
  check(started.stdout.includes("running at"), `tailory ui printed no address: ${started.stdout}`);

  const stopped = await tailory(["stop"]);
  check(stopped.code === 0, `tailory stop exited with ${stopped.code}: ${stopped.stderr}`);
  check(stopped.stdout.includes("Tailory stopped."), `tailory stop said: ${stopped.stdout}`);
  check(existsSync(path.join(dataDir, "database")), "tailory stop lost the database it created");

  console.log("Global install smoke test passed.");
} finally {
  if (dataDir) {
    const pid = readJson(path.join(dataDir, "server.json"))?.pid;
    if (pid) {
      try {
        process.kill(pid);
      } catch {}
    }
  }
  await delay(500);
  rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}
