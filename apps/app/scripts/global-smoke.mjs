// Installs the packed app with `npm install -g` into a temporary prefix and checks the installed
// bin the way a person uses it: --version, the bundled skill, `tailory ui`, `tailory stop`,
// `tailory skill install|status|remove` (real pinned Skills CLI, one picked agent), and one
// `tailory update` against a stubbed npm. The data folder must stay under the test folder, never
// inside the package directory. No real registry update is run.
//
// The publish workflow runs this in the job that packs the published file, so the Skills CLI comes
// from the lockfile: the root dev dependency `skills` must match SKILLS_CLI_VERSION in
// src/server/skill.ts, or `skill install` fails here.
//
//   node apps/app/scripts/global-smoke.mjs [--tarball <absolute path>]

import { execFile, execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { findTarball } from "./pack.mjs";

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
  XDG_STATE_HOME: path.join(work, "state"),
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

// For the commands that run `npx skills@<pinned>`: from inside the repository npx finds the
// installed copy, and offline it cannot download another one.
const lockedSkills = {
  cwd: fileURLToPath(new URL("..", import.meta.url)),
  env: { ...env, npm_config_offline: "true" },
  timeout: 300_000,
};

/** Runs the global bin shim to the end and returns what it printed. */
const tailory = (args, options = {}) =>
  new Promise((resolve) => {
    execFile(
      shim,
      args,
      { env, encoding: "utf8", timeout: 90_000, shell: windows, ...options },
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
  const tarball = findTarball();
  execFileSync("npm", ["install", "-g", "--no-audit", "--no-fund", "--prefix", prefix, tarball], {
    env,
    stdio: ["ignore", "ignore", "inherit"],
    shell: windows,
  });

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

  // The real pinned Skills CLI, non-interactively, for one picked agent (codex reads the
  // canonical ~/.agents/skills). The stored pick is seeded the way a terminal install leaves it,
  // so the product's non-interactive path passes `--agent codex -y` itself.
  const versionText = version.stdout.trim();
  writeFileSync(
    path.join(dataDir, "preferences.json"),
    `${JSON.stringify({
      skill: {
        choice: "installed",
        version: versionText,
        at: new Date().toISOString(),
        agents: ["codex"],
      },
    })}\n`
  );
  const skillInstall = await tailory(["skill", "install"], lockedSkills);
  check(
    skillInstall.code === 0,
    `tailory skill install exited with ${skillInstall.code}: ${skillInstall.stderr}`
  );
  check(
    existsSync(path.join(home, ".agents", "skills", "tailory", "SKILL.md")),
    "skill install left no canonical copy"
  );
  const skillStatus = await tailory(["skill", "status", "--json"]);
  const skillJson = JSON.parse(skillStatus.stdout);
  check(skillStatus.code === 0, `skill status exited with ${skillStatus.code}`);
  check(skillJson.installed === true, "skill status says not installed after install");
  check(
    JSON.stringify(skillJson.agents) === JSON.stringify(["codex", "universal"]),
    `skill status agents: ${JSON.stringify(skillJson.agents)}`
  );
  check(skillJson.matchesCli === true, "the installed skill differs from the bundled one");

  const skillRemove = await tailory(["skill", "remove"], lockedSkills);
  check(
    skillRemove.code === 0,
    `tailory skill remove exited with ${skillRemove.code}: ${skillRemove.stderr}`
  );
  const afterRemove = JSON.parse((await tailory(["skill", "status", "--json"])).stdout);
  check(afterRemove.preference === "declined", "remove did not record the decline");
  check(
    Array.isArray(afterRemove.agents) && afterRemove.agents.length === 0,
    "remove did not clear the stored agents"
  );
  check(
    !existsSync(path.join(home, ".agents", "skills", "tailory", "SKILL.md")),
    "remove left the canonical copy behind"
  );

  // One `tailory update` against a stubbed npm (a fake node tree whose npm-cli.js logs calls and
  // answers root/view; its install is a no-op, so the shim verify correctly reports the mismatch
  // and the recovery lines name the way back). This exercises the Windows spawn path too.
  const fakeNodeDir = path.join(work, "fake-node", "bin");
  const fakeCliDir = path.join(work, "fake-node", "lib", "node_modules", "npm", "bin");
  mkdirSync(fakeNodeDir, { recursive: true });
  mkdirSync(fakeCliDir, { recursive: true });
  const fakeNode = path.join(fakeNodeDir, windows ? "node.exe" : "node");
  // Copy, don't symlink: node resolves process.execPath through symlinks to the real install,
  // which would defeat the stub npm-cli.js layout below.
  copyFileSync(process.execPath, fakeNode);
  const npmLog = path.join(work, "stub-npm-calls.jsonl");
  writeFileSync(
    path.join(fakeCliDir, "npm-cli.js"),
    [
      'const fs = require("node:fs");',
      'fs.appendFileSync(process.env.FAKE_NPM_LOG, JSON.stringify(process.argv.slice(2)) + "\\n");',
      "const a = process.argv.slice(2);",
      'if (a[0] === "root") console.log(process.env.FAKE_GLOBAL_ROOT);',
      'else if (a[0] === "view") console.log(process.env.FAKE_VIEW_VERSION);',
      "",
    ].join("\n")
  );
  // The stubbed target derives from the packed version, so this passes unstamped (0.0.0) and
  // stamped (0.0.0-dev.<timestamp>) alike: one tick newer than whatever was packed.
  const devStamp = versionText.match(/^0\.0\.0-dev\.(\d+)$/);
  const stubTarget = devStamp ? `0.0.0-dev.${BigInt(devStamp[1]) + 1n}` : "0.0.0-dev.999999";
  const stubEnv = {
    ...env,
    FAKE_NPM_LOG: npmLog,
    FAKE_GLOBAL_ROOT: path.dirname(pkgDir),
    FAKE_VIEW_VERSION: stubTarget,
  };
  const updated = await new Promise((resolve) => {
    execFile(
      fakeNode,
      [path.join(pkgDir, "bin", "tailory.mjs"), "update", "--channel", "dev", "--json"],
      { env: stubEnv, encoding: "utf8", timeout: 120_000, shell: false },
      (error, stdout, stderr) =>
        resolve({
          code: error ? (typeof error.code === "number" ? error.code : -1) : 0,
          stdout,
          stderr,
        })
    );
  });
  check(updated.code === 1, `stubbed update exited with ${updated.code}: ${updated.stdout}`);
  const updateJson = JSON.parse(updated.stdout);
  check(
    updateJson.code === "verify-failed",
    `the stubbed (no-op) install must fail shim verification, got ${updateJson.code}`
  );
  const npmCalls = readFileSync(npmLog, "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  check(
    npmCalls.some((call) => call[0] === "root" && call[1] === "-g"),
    "update never asked npm for the global root"
  );
  check(
    npmCalls.some((call) => call[0] === "view" && call[1] === "tailory@dev"),
    "update never looked the dev target up"
  );
  check(
    npmCalls.some((call) => call[0] === "install" && call.includes(`tailory@${stubTarget}`)),
    "update never installed the exact stubbed target"
  );
  check(updated.stderr.includes("tailory ui"), "a failed update left no recovery command");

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
