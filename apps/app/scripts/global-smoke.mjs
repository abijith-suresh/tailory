// Installs the packed app with `npm install -g` into a temporary prefix and uses the installed
// command as a person does. Then installs a newer build over the running Tailory, which is how it
// updates: the next command must work and find what was saved. The prefix, home, npm cache and
// data folder are all temporary.
//
//   node apps/app/scripts/global-smoke.mjs [--tarball <absolute path>]

import { execFile, execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import { findTarball } from "./pack.mjs";

const windows = process.platform === "win32";

const check = (condition, message) => {
  if (!condition) throw new Error(`Global smoke test failed: ${message}`);
};

const work = mkdtempSync(path.join(tmpdir(), "tailory-global-"));
const prefix = path.join(work, "prefix");
const home = path.join(work, "home");
mkdirSync(home);
const env = {
  ...process.env,
  HOME: home,
  USERPROFILE: home,
  XDG_DATA_HOME: path.join(work, "xdg"),
  LOCALAPPDATA: path.join(work, "local"),
  npm_config_cache: path.join(work, "npm-cache"),
  npm_config_prefix: prefix,
  // Any free port, also for the server the newer build starts.
  PORT: "0",
};
delete env.npm_command;

const pkgDir = windows
  ? path.join(prefix, "node_modules", "tailory")
  : path.join(prefix, "lib", "node_modules", "tailory");
const shim = windows ? path.join(prefix, "tailory.cmd") : path.join(prefix, "bin", "tailory");

const npm = (args, cwd = work) =>
  execFileSync("npm", args, { cwd, env, stdio: ["ignore", "ignore", "inherit"], shell: windows });
const install = (tarball) =>
  npm(["install", "-g", "--no-audit", "--no-fund", "--prefix", prefix, tarball]);

/** Runs the installed command to the end and returns what it printed. */
const tailory = (args) =>
  new Promise((resolve) => {
    execFile(
      shim,
      args,
      { cwd: work, env, encoding: "utf8", timeout: 90_000, shell: windows },
      (error, stdout, stderr) =>
        resolve({
          code: error ? (typeof error.code === "number" ? error.code : -1) : 0,
          stdout,
          stderr,
        })
    );
  });

/** Runs a command that must work, and returns its data. */
const works = async (...args) => {
  const { code, stdout, stderr } = await tailory(args);
  check(code === 0, `tailory ${args.join(" ")} exited with ${code}: ${stdout}${stderr}`);
  return JSON.parse(stdout).data;
};

let dataDir;
const serverInfo = () => {
  try {
    return JSON.parse(readFileSync(path.join(dataDir, "server.json"), "utf8"));
  } catch {
    return null;
  }
};
const isRunning = (pid) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

/** The installed package as a newer build would pack it: the same code under another build id. */
const packNextBuild = (build) => {
  const next = path.join(work, "next");
  cpSync(pkgDir, next, { recursive: true });
  for (const file of readdirSync(path.join(next, "dist"), { recursive: true })) {
    if (!file.endsWith(".js")) continue;
    const full = path.join(next, "dist", file);
    const code = readFileSync(full, "utf8");
    if (code.includes(build)) writeFileSync(full, code.replaceAll(build, "next-build"));
  }
  npm(["pack", "--ignore-scripts", "--pack-destination", work], next);
  const name = readdirSync(work).find((file) => file.endsWith(".tgz"));
  check(name, "packing the newer build made no file");
  return path.join(work, name);
};

try {
  install(findTarball());

  for (const file of ["dist/cli.js", "dist/server/main.js", "skills/tailory/SKILL.md", "LICENSE"]) {
    check(existsSync(path.join(pkgDir, file)), `the package has no ${file}`);
  }
  check(existsSync(shim), `npm made no global command at ${shim}`);
  check((await tailory(["--version"])).stdout.trim(), "tailory --version printed nothing");

  ({ dataDir } = await works("server", "status"));
  check(dataDir?.startsWith(work), `the data folder ${dataDir} is outside the test folder`);
  writeFileSync(path.join(work, "posting.txt"), "\ufeffYou'll own checkout.\r\n\r\nWe're small.");
  const job = ["--company", "Kept", "--role", "Engineer", "--job-description", "@posting.txt"];
  const { id } = await works("application", "create", ...job);

  const old = serverInfo();
  install(packNextBuild(old.build));
  check(isRunning(old.pid), "installing over it ended the running Tailory");

  const { jobDescription } = await works("application", "get", id);
  check(
    jobDescription === "You'll own checkout.\r\n\r\nWe're small.",
    `the newer build lost what was saved: ${jobDescription}`
  );
  const next = serverInfo();
  check(next.build === "next-build", "the newer build still uses the old server");
  check(!isRunning(old.pid), "the old server is still running");

  check((await works("server", "stop")).stopped, "tailory server stop didn't stop it");

  console.log("Global install smoke test passed.");
} finally {
  const pid = dataDir && serverInfo()?.pid;
  if (pid && isRunning(pid)) process.kill(pid);
  await delay(500);
  rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}
