// Installs the packed app in an empty folder and checks the one background server the way people
// and agents use it: any command starts it, commands started together share it, a new version
// replaces it, and it stops when asked or when nothing uses it. Every path is a fresh temporary
// folder: no real data folder or browser.
//
//   node apps/app/scripts/launch-smoke.mjs [--tarball <absolute path>]

import { execFile, execFileSync, spawn } from "node:child_process";
import {
  appendFileSync,
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { request } from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import { findTarball } from "./pack.mjs";

const windows = process.platform === "win32";

const check = (condition, message) => {
  if (!condition) throw new Error(`Launch smoke test failed: ${message}`);
};

const waitFor = async (condition, ms, message) => {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (await condition()) return;
    await delay(100);
  }
  check(false, message);
};

/** Holds a free port until told to let go. */
const holdPort = () =>
  new Promise((resolve) => {
    const holder = createServer();
    holder.listen(0, "127.0.0.1", () => {
      const { port } = holder.address();
      resolve({ port, free: () => new Promise((done) => holder.close(done)) });
    });
  });

const work = mkdtempSync(path.join(tmpdir(), "tailory-launch-"));
// Every folder the app could take its data folder from points inside `work`.
const home = path.join(work, "home");
const env = {
  ...process.env,
  HOME: home,
  USERPROFILE: home,
  XDG_DATA_HOME: path.join(work, "xdg"),
  LOCALAPPDATA: path.join(work, "local"),
};
delete env.npm_command;
const project = path.join(work, "project");
const installed = path.join(project, "node_modules", "tailory");
const cli = path.join(installed, "dist", "cli.js");
let dataDir;

/** Runs a program to the end, once everything it printed to has closed. */
const run = (file, args, extraEnv = {}) =>
  new Promise((resolve) => {
    const started = performance.now();
    execFile(
      file,
      args,
      { env: { ...env, ...extraEnv }, encoding: "utf8", timeout: 90_000, maxBuffer: 1e8 },
      (error, stdout, stderr) =>
        resolve({
          code: error ? (typeof error.code === "number" ? error.code : -1) : 0,
          stdout,
          stderr,
          ms: performance.now() - started,
        })
    );
  });
const tailory = (args, extraEnv) => run(process.execPath, [cli, ...args], extraEnv);

/** Runs an agent's command and returns its JSON. */
const command = async (name, input = {}, extraEnv = {}) => {
  const result = await tailory([name, "--input", JSON.stringify(input)], extraEnv);
  check(result.code === 0, `${name} failed: ${result.stderr}`);
  return JSON.parse(result.stdout.slice(result.stdout.indexOf("\n") + 1));
};

/** Checks that a command that can't work says why in one plain message. */
const refuses = async (args, said, extraEnv) => {
  const { code, stderr } = await tailory(args, extraEnv);
  const line = `tailory ${args.join(" ")}`;
  check(code === 1, `${line} exited with ${code}`);
  check(stderr.includes(said), `${line} said: ${stderr}`);
  check(stderr.trim().split("\n").length === 1, `${line} said more than one line: ${stderr}`);
};

const serverFile = () => path.join(dataDir, "server.json");
const serverInfo = () => {
  try {
    return JSON.parse(readFileSync(serverFile(), "utf8"));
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
/** The processes running the installed `tailory`. */
const processes = () =>
  execFileSync("ps", ["-A", "-o", "command="], { encoding: "utf8" })
    .split("\n")
    .filter((line) => line.includes(cli));

/** A visible tab checking in. */
const checkIn = async (url) => {
  try {
    return (await fetch(`${url}/presence`, { method: "POST" })).status === 204;
  } catch {
    return false;
  }
};

const stopServer = async () => {
  const { pid } = serverInfo();
  const stopped = await tailory(["stop"]);
  check(stopped.code === 0, `tailory stop exited with ${stopped.code}: ${stopped.stderr}`);
  check(stopped.stdout.includes("Tailory stopped."), `tailory stop said: ${stopped.stdout}`);
  await waitFor(() => !isRunning(pid), 5_000, "the server is still running after tailory stop");
  return stopped;
};

/** A command the server has taken on and can't finish until the test sends the rest of it. */
const slowCommand = async ({ url, key }) => {
  let finish;
  const answer = new Promise((resolve, reject) => {
    const req = request(
      `${url}/cli/create_application`,
      { method: "POST", headers: { "x-tailory-key": key, expect: "100-continue" } },
      (res) => {
        res.resume();
        res.on("end", () => resolve(res.statusCode));
      }
    );
    req.on("error", reject);
    finish = () => req.end('{"company":"Slow","role":"Engineer"}');
    req.on("continue", () => req.write(" "));
  });
  await delay(300);
  return { answer, finish };
};

try {
  const tarball = findTarball();
  mkdirSync(project);
  mkdirSync(home);
  writeFileSync(path.join(project, "package.json"), '{ "private": true }\n');
  execFileSync(
    "npm",
    ["install", "--no-audit", "--no-fund", "--cache", path.join(work, "npm-cache"), tarball],
    { cwd: project, stdio: ["ignore", "ignore", "inherit"], shell: windows }
  );
  const { port, free } = await holdPort();
  env.PORT = String(port);

  // Starts that fail together each say why, and leave nothing running.
  await Promise.all(
    Array.from({ length: 6 }, () =>
      refuses(
        ["get-profile"],
        `Port ${port} is already in use. To use another, run tailory ui --port <port>.`
      )
    )
  );
  await free();
  dataDir = [
    path.join(env.XDG_DATA_HOME, "tailory"),
    path.join(env.LOCALAPPDATA, "Tailory"),
    path.join(home, "Library", "Application Support", "Tailory"),
  ].find((folder) => existsSync(folder));
  check(dataDir, "no data folder inside the test folder");
  check(!serverInfo(), "a failed start left server.json behind");
  rmSync(dataDir, { recursive: true });

  // Twelve commands at once on a new computer: all work, through one server.
  const twelve = await Promise.all(
    Array.from({ length: 12 }, (_, index) =>
      command("create-application", { company: `Company ${index}`, role: "Engineer" })
    )
  );
  check(new Set(twelve.map((made) => made.application.id)).size === 12, "ids repeat");
  check((await command("list-applications")).applications.length === 12, "not all were saved");
  if (!windows) {
    await waitFor(() => processes().length === 1, 25_000, "more than one server is left");
  }
  const { url, pid, key } = serverInfo();
  check(url === `http://127.0.0.1:${port}`, `it runs at ${url}, not on port ${port}`);

  // tailory ui finds the same server.
  const ui = await tailory(["ui"]);
  check(ui.code === 0 && ui.stdout.includes(`running at ${url}`), `tailory ui said: ${ui.stdout}`);
  check(!ui.stdout.includes(key), "tailory ui printed the key");
  check((await fetch(`${url}/stop`, { method: "POST" })).status === 403, "/stop needs no key");
  const second = await tailory([]);
  check(second.stdout.includes(`already running at ${url}`), `a second one said: ${second.stdout}`);
  check(serverInfo().pid === pid, "another server took over");

  // Mistakes and a reader that leaves early.
  await refuses(["get-profile", "--input", "@missing.json"], "Can't read missing.json");
  if (!windows) {
    await command("update-profile", {
      replace: { basics: { name: "Launch Smoke", summary: "Long. ".repeat(20_000) } },
    });
    const head = await run("sh", ["-c", `"${process.execPath}" "${cli}" get-profile | head -n 1`]);
    check(head.stdout.startsWith("Profile:"), `get-profile | head printed: ${head.stdout}`);
    check(head.stderr === "", `get-profile | head said: ${head.stderr}`);
  }

  // The files under a running server go away, as when npm replaces them. The server keeps
  // working, pages and page fit included, though it has printed nothing yet since it started.
  await stopServer();
  await command("get-profile");
  const old = serverInfo();
  const away = path.join(work, "away");
  renameSync(installed, away);
  const page = await (await fetch(old.url)).text();
  const script = page.match(/src="(\/assets\/[^"]+\.js)"/)?.[1];
  check(script && (await fetch(old.url + script)).status === 200, "its pages lost their script");
  const written = await fetch(`${old.url}/cli/create_application`, {
    method: "POST",
    headers: { "x-tailory-key": old.key },
    body: '{"company":"Replaced","role":"Engineer"}',
  });
  const { text } = await written.json();
  check(text?.includes('"pagesNeeded":'), `a write without the package's files answered: ${text}`);

  // Another build in its place: its first commands wait for the old server to finish a command,
  // then replace it.
  cpSync(away, installed, { recursive: true });
  for (const file of readdirSync(path.join(installed, "dist"), { recursive: true })) {
    if (!file.endsWith(".js")) continue;
    const full = path.join(installed, "dist", file);
    const code = readFileSync(full, "utf8");
    if (code.includes(old.build)) writeFileSync(full, code.replaceAll(old.build, "another-build"));
  }
  const slow = await slowCommand(old);
  const next = Promise.all([1, 2, 3, 4].map(() => command("list-applications")));
  await delay(1_000);
  check(serverInfo().pid === old.pid, "the old server was replaced before it finished its work");
  slow.finish();
  check((await slow.answer) === 200, "the old server didn't finish the command it had taken on");
  for (const { applications } of await next) {
    const companies = applications.map((application) => application.company);
    check(companies.includes("Slow"), "the new server lost what the old one saved");
  }
  check(serverInfo().build === "another-build", "the new version still uses the old server");
  check(!isRunning(old.pid), "the old server is still running");

  // Killed in the middle of a run of writes, it has everything it confirmed, and the next command
  // works at once.
  const victim = serverInfo();
  const confirmed = [];
  try {
    for (let count = 1; ; count++) {
      const response = await fetch(`${victim.url}/cli/create_application`, {
        method: "POST",
        headers: { "x-tailory-key": victim.key },
        body: JSON.stringify({ company: `Write ${count}`, role: "Engineer" }),
      });
      if (!response.ok) throw new Error(`create_application answered ${response.status}`);
      confirmed.push(`Write ${count}`);
      // Not waited for, so it lands while a later write is under way.
      if (count === 5) setTimeout(() => process.kill(victim.pid, "SIGKILL"), 50);
    }
  } catch (error) {
    check(confirmed.length >= 5, `the writes before the kill failed: ${error}`);
  }
  const survived = (await command("list-applications")).applications.map((made) => made.company);
  const lost = confirmed.filter((company) => !survived.includes(company));
  check(lost.length === 0, `kill -9 lost confirmed writes: ${lost.join(", ")}`);
  const stopped = await stopServer();
  check((await tailory(["stop"])).stdout.includes("isn't running"), "a second stop found it");

  // From PowerShell, with its output piped: the pipe closes when the command ends, not when the
  // server it started does.
  if (windows) {
    const shell = await run(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", "& $env:NODE_EXE $env:CLI get-profile"],
      { NODE_EXE: process.execPath, CLI: cli }
    );
    check(shell.code === 0 && shell.stdout.startsWith("Profile:"), `PowerShell: ${shell.stderr}`);
    check(shell.ms < 60_000, `PowerShell waited ${Math.round(shell.ms)} ms`);
    check(isRunning(serverInfo()?.pid), "the server ended with the command that started it");
    await stopServer();
  }

  // A data file that can't be read is named and left alone.
  const dataFile = path.join(dataDir, "tailory.db");
  const intact = readFileSync(dataFile);
  const damaged = intact.subarray(0, 5_000);
  writeFileSync(dataFile, damaged);
  await refuses(["get-profile"], `can't read ${dataFile}`);
  check(readFileSync(dataFile).equals(damaged), "Tailory changed a data file it can't read");
  writeFileSync(dataFile, intact);

  // A sandbox that blocks loopback, first when listening and then when connecting.
  const blocked = path.join(work, "blocked.cjs");
  writeFileSync(
    blocked,
    `const net = require("node:net");
    const deny = (syscall) => function () {
      const error = Object.assign(new Error("denied"), { code: "EPERM", syscall });
      process.nextTick(() => (this.destroy ? this.destroy(error) : this.emit("error", error)));
      return this;
    };
    net.Server.prototype.listen = deny("listen");
    net.Socket.prototype.connect = deny("connect");`
  );
  const sandbox = { NODE_OPTIONS: `--require "${blocked.replaceAll("\\", "/")}"` };
  await refuses(["get-profile"], "Allow it to listen and connect on 127.0.0.1", sandbox);
  await command("get-profile");
  await refuses(["get-profile"], "Allow it to listen and connect on 127.0.0.1", sandbox);
  await stopServer();

  // A data folder that was used before and is read-only now, as on a read-only disk.
  const readOnly = path.join(work, "read-only.cjs");
  writeFileSync(
    readOnly,
    `const fs = require("node:fs");
    for (const name of ["chmodSync", "openSync", "writeFileSync"]) {
      const real = fs[name];
      fs[name] = (file, ...rest) => {
        if (!String(file).startsWith(${JSON.stringify(dataDir)})) return real(file, ...rest);
        throw Object.assign(new Error("read-only"), { code: "EROFS" });
      };
    }
    require("node:module").syncBuiltinESMExports();`
  );
  await refuses(["get-profile"], `isn't allowed to write to ${dataDir}`, {
    NODE_OPTIONS: `--require "${readOnly.replaceAll("\\", "/")}"`,
  });

  // Windows has no such mode, and root may write anywhere.
  if (!windows && process.getuid() !== 0) {
    const locked = path.join(work, "locked");
    mkdirSync(locked, { mode: 0o500 });
    const lockedEnv = { XDG_DATA_HOME: locked, HOME: locked };
    await refuses(["get-profile"], "isn't allowed to write to", lockedEnv);
  }

  // Beside an earlier version's data it starts empty, and says once where that data is.
  const older = path.join(work, "older", path.relative(work, dataDir));
  mkdirSync(path.join(older, "database"), { recursive: true });
  const olderHome = Object.fromEntries(
    ["HOME", "XDG_DATA_HOME", "LOCALAPPDATA"].map((name) => [
      name,
      path.join(work, "older", path.relative(work, env[name])),
    ])
  );
  olderHome.USERPROFILE = olderHome.HOME;
  const told = await tailory(["get-profile"], olderHome);
  check(told.stderr.includes(path.join(older, "database")), `it said: ${told.stderr}`);
  const again = await tailory(["get-profile"], olderHome);
  check(again.code === 0 && again.stderr === "", `it said again: ${again.stderr}`);
  await tailory(["stop"], olderHome);

  // Idle: a visible tab keeps it running, also across the computer's sleep. Without one it stops.
  await command("get-profile", {}, { TAILORY_IDLE_MS: "2000" });
  const idle = serverInfo();
  for (let count = 0; count < 8; count++) {
    check(await checkIn(idle.url), "it stopped while a tab was checking in");
    await delay(400);
  }
  if (!windows) {
    process.kill(idle.pid, "SIGSTOP");
    await delay(3_000);
    process.kill(idle.pid, "SIGCONT");
    await delay(400);
    check(await checkIn(idle.url), "it stopped on waking, before the tab could check in");
  }
  await waitFor(() => !isRunning(idle.pid), 20_000, "it didn't stop when idle");
  check(!existsSync(serverFile()), "the idle server left server.json behind");

  // --open asks the system opener, and a missing opener is no failure. Windows' opener would
  // start a real browser.
  if (!windows) {
    const fakeBin = path.join(work, "fake-bin");
    const opened = path.join(work, "opened.txt");
    mkdirSync(fakeBin);
    const opener = path.join(fakeBin, process.platform === "darwin" ? "open" : "xdg-open");
    writeFileSync(opener, `#!/bin/sh\nprintf '%s' "$1" > "${opened}"\n`);
    chmodSync(opener, 0o755);
    const withOpen = await tailory(["ui", "--open"], { PATH: fakeBin });
    check(withOpen.code === 0, `tailory ui --open exited with ${withOpen.code}`);
    check(readFileSync(opened, "utf8") === url, "--open opened another address");
    const noOpener = await tailory(["ui", "--open"], { PATH: path.join(work, "empty") });
    check(noOpener.code === 0, `tailory ui --open without an opener exited ${noOpener.code}`);
    check(noOpener.stderr.includes("Couldn't open a browser"), `said: ${noOpener.stderr}`);
    await stopServer();
  }

  // In a terminal it is the same server, but doesn't stop when idle. Commands find it, and it says
  // so when tailory stop ends it.
  const terminal = spawn(process.execPath, [cli], {
    env: { ...env, TAILORY_IDLE_MS: "300" },
    stdio: ["ignore", "pipe", "inherit"],
  });
  let printed = "";
  terminal.stdout.on("data", (chunk) => {
    printed += chunk;
  });
  const ended = new Promise((resolve) => terminal.once("exit", resolve));
  await waitFor(() => printed.includes("Ready in"), 60_000, "tailory in a terminal didn't start");
  await delay(1_000);
  const found = await tailory(["ui"]);
  check(found.stdout.includes(`running at ${url}`), `tailory ui said: ${found.stdout}`);
  await stopServer();
  check((await ended) === 0, "tailory in a terminal didn't exit with 0");
  check(printed.includes("another tailory command asked"), `it ended without a word: ${printed}`);

  const summary = [
    `### One background server on ${process.platform}`,
    "",
    "| Step | Time |",
    "| --- | --- |",
    `| A command, server running | ${Math.round(again.ms)} ms |`,
    `| A command that starts the server | ${Math.round(told.ms)} ms |`,
    `| tailory stop | ${Math.round(stopped.ms)} ms |`,
    "",
  ].join("\n");
  console.log(summary);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
  console.log("Launch smoke test passed.");
} finally {
  // Whatever is still running from this test goes.
  const left = dataDir && serverInfo()?.pid;
  if (left && isRunning(left)) process.kill(left);
  await delay(500);
  rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}
