// Installs the packed app in an empty folder and checks the one background server the way people
// and agents use it: any command starts it, commands started together share it, a new version
// replaces it, and it stops when asked or when nothing uses it. Every path is a fresh temporary
// folder: no real data folder or browser.
//
//   node apps/app/scripts/launch-smoke.mjs [--tarball <absolute path>]

import { execFile, execFileSync, spawn, spawnSync } from "node:child_process";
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

/** Runs a command that must work, and returns its data. */
const command = async (args, extraEnv) => {
  const result = await tailory(args.split(" "), extraEnv);
  check(result.code === 0, `tailory ${args} failed: ${result.stdout}${result.stderr}`);
  return JSON.parse(result.stdout).data;
};

/** Checks that a command that can't work says why, in one JSON object. */
const refuses = async (args, reason, said, extraEnv) => {
  const { code, stdout, stderr } = await tailory(args.split(" "), extraEnv);
  check(code === 1, `tailory ${args} exited with ${code}`);
  const { ok, error } = JSON.parse(stdout);
  check(ok === false && error.reason === reason, `tailory ${args} answered: ${stdout}`);
  check(`${error.message} ${error.action}`.includes(said), `tailory ${args} answered: ${stdout}`);
  check(stderr === "", `tailory ${args} also said: ${stderr}`);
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
    return (await fetch(`${url}/presence`, { method: "POST" })).ok;
  } catch {
    return false;
  }
};

const stopServer = async () => {
  const { pid } = serverInfo();
  const stopped = await tailory(["server", "stop"]);
  check(stopped.stdout === '{"ok":true,"data":{"stopped":true}}\n', `stop said: ${stopped.stdout}`);
  await waitFor(() => !isRunning(pid), 5_000, "the server is still running after it was stopped");
  return stopped;
};

/** A command the server has taken on and can't finish until the test sends the rest of it. */
const slowCommand = async ({ url, key }) => {
  let finish;
  const answer = new Promise((resolve, reject) => {
    const req = request(
      `${url}/cli/application/create`,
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
      refuses("profile get", "port-taken", `Port ${port} is already in use.`)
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
      command(`application create --company Company-${index} --role Engineer`)
    )
  );
  check(new Set(twelve.map((made) => made.id)).size === 12, "ids repeat");
  check((await command("application list")).applications.length === 12, "not all were saved");
  if (!windows) {
    await waitFor(() => processes().length === 1, 25_000, "more than one server is left");
  }
  const { url, pid } = serverInfo();
  check(url === `http://127.0.0.1:${port}`, `it runs at ${url}, not on port ${port}`);

  // tailory ui finds the same server.
  const ui = await tailory(["ui", "--print"]);
  check(ui.stdout === `{"ok":true,"data":{"url":"${url}"}}\n`, `tailory ui said: ${ui.stdout}`);
  check((await fetch(`${url}/stop`, { method: "POST" })).status === 403, "/stop needs no key");
  await refuses("server run", "already-running", `already running at ${url}`);
  check(serverInfo().pid === pid, "another server took over");
  const status = await command("server status");
  check(status.running && status.url === url && status.dataDir === dataDir, "status is wrong");

  // Text from a file and from a pipe, a pipe nothing reads, and a reader that leaves early.
  const posting = "You'll own checkout.\n\nWe're small.";
  const { id } = twelve[0];
  const get = async () => (await command(`application get ${id}`)).jobDescription;
  writeFileSync(path.join(work, "posting.txt"), `\ufeff${posting}`, "utf16le");
  await command(`application update ${id} --job-description @${path.join(work, "posting.txt")}`);
  check((await get()) === posting, "a posting from a file changed on the way");
  await refuses("profile update --input @missing.json", "file", "Can't read missing.json");
  const pipe = (args, text) => {
    const { stdout } = spawnSync(process.execPath, [cli, ...args.split(" ")], { env, input: text });
    return JSON.parse(stdout);
  };
  const piped = `\ufeffIt's from a pipe.\n${posting}`;
  check(pipe(`application update ${id} --job-description -`, piped).ok, "a pipe wasn't read");
  check((await get()) === piped.slice(1), "a posting from a pipe changed on the way");
  const stray = pipe(`application update ${id} --status applied`, "a note");
  check(stray.error?.action.includes("--notes -"), `a stray pipe answered: ${stray}`);
  if (!windows) {
    const resume = { basics: { name: "Launch Smoke", summary: "Long. ".repeat(20_000) } };
    const replaced = pipe("profile update --input -", JSON.stringify({ replace: resume }));
    check(replaced.ok, "a long resume wasn't saved");
    const head = await run("sh", ["-c", `"${process.execPath}" "${cli}" profile get | head -c 9`]);
    check(head.stdout === '{"ok":tru', `profile get | head printed: ${head.stdout}`);
    check(head.stderr === "", `profile get | head said: ${head.stderr}`);

    // A pipe that opens and stays empty doesn't hold a write up.
    const open = spawn(process.execPath, [cli, "application", "update", id, "--archived"], { env });
    const opened = performance.now();
    const code = await new Promise((resolve) => open.once("exit", resolve));
    open.stdin.destroy();
    const held = performance.now() - opened;
    check(code === 0 && held < 5_000, `with an open pipe: exit ${code}, ${Math.round(held)} ms`);

    const shell = async (script) => {
      const typed = script.replace("tailory ", '"$NODE" "$CLI" ');
      const { stdout } = await run("sh", ["-c", typed], { NODE: process.execPath, CLI: cli });
      return JSON.parse(stdout);
    };
    // An export that runs out of room leaves no broken file, and the file it was to replace whole.
    const exported = path.join(work, "exported");
    mkdirSync(exported);
    const pdf = path.join(exported, "resume.pdf");
    const small = "ulimit -f 1; tailory profile export --output";
    check((await shell(`${small} "${pdf}"`)).error?.reason === "file", "half a file was written");
    check(readdirSync(exported).length === 0, "a failed export left a broken file");
    check((await shell(`tailory profile export --output "${pdf}"`)).ok, "the export failed");
    const whole = readFileSync(pdf);
    check((await shell(`${small} "${pdf}" --force`)).error?.reason === "file", "it was replaced");
    check(readFileSync(pdf).equals(whole), "a failed export broke the file it was to replace");
    check(readdirSync(exported).length === 1, "a failed export left its temporary file");

    // Ctrl+C halfway through writing: the file is whole, and the command ends as Ctrl+C ends one.
    const halfway = path.join(work, "halfway.cjs");
    writeFileSync(
      halfway,
      `const fs = require("node:fs");
      fs.writeFileSync = (file, bytes, { flag, mode }) => {
        const open = fs.openSync(file, flag, mode);
        fs.writeSync(open, bytes, 0, 100);
        process.kill(process.pid, process.env.SEND);
        fs.writeSync(open, bytes, 100);
        fs.closeSync(open);
      };
      require("node:module").syncBuiltinESMExports();`
    );
    for (const [SEND, ...force] of [["SIGINT"], ["SIGTERM", "--force"]]) {
      if (force.length === 0) rmSync(pdf);
      const { signal } = spawnSync(
        process.execPath,
        ["--require", halfway, cli, "profile", "export", "--output", pdf, ...force],
        { env: { ...env, SEND } }
      );
      check(signal === SEND, `${SEND} while writing ended it with ${signal}`);
      check(readFileSync(pdf).length === whole.length, `${SEND} broke the file being written`);
      check(readdirSync(exported).length === 1, `${SEND} left a temporary file`);
    }
  }

  // The files under a running server go away, as when npm replaces them. The server keeps
  // working, pages and page fit included, though it has printed nothing yet since it started.
  await stopServer();
  await command("profile get");
  const old = serverInfo();
  const away = path.join(work, "away");
  renameSync(installed, away);
  const page = await (await fetch(old.url)).text();
  const script = page.match(/src="(\/assets\/[^"]+\.js)"/)?.[1];
  check(script && (await fetch(old.url + script)).status === 200, "its pages lost their script");
  const written = await fetch(`${old.url}/cli/application/create`, {
    method: "POST",
    headers: { "x-tailory-key": old.key },
    body: '{"company":"Replaced","role":"Engineer"}',
  });
  const { data } = await written.json();
  check(data?.page?.pagesNeeded, "a write without the package's files couldn't measure the page");

  // Another build in its place: its first commands wait for the old server to finish a command,
  // then replace it, on its port though none was asked for.
  cpSync(away, installed, { recursive: true });
  for (const file of readdirSync(path.join(installed, "dist"), { recursive: true })) {
    if (!file.endsWith(".js")) continue;
    const full = path.join(installed, "dist", file);
    const code = readFileSync(full, "utf8");
    if (code.includes(old.build)) writeFileSync(full, code.replaceAll(old.build, "another-build"));
  }
  const slow = await slowCommand(old);
  const next = Promise.all([1, 2, 3, 4].map(() => command("application list", { PORT: "" })));
  await delay(1_000);
  check(serverInfo().pid === old.pid, "the old server was replaced before it finished its work");
  slow.finish();
  check((await slow.answer) === 200, "the old server didn't finish the command it had taken on");
  for (const { applications } of await next) {
    const companies = applications.map((application) => application.company);
    check(companies.includes("Slow"), "the new server lost what the old one saved");
  }
  check(serverInfo().build === "another-build", "the new version still uses the old server");
  check(
    serverInfo().url === old.url,
    `the new server moved from ${old.url} to ${serverInfo().url}`
  );
  await waitFor(() => !isRunning(old.pid), 5_000, "the old server is still running");

  // Killed in the middle of a run of writes, it has everything it confirmed, and the next command
  // works at once.
  const victim = serverInfo();
  const confirmed = [];
  try {
    for (let count = 1; ; count++) {
      const response = await fetch(`${victim.url}/cli/application/create`, {
        method: "POST",
        headers: { "x-tailory-key": victim.key },
        body: JSON.stringify({ company: `Write ${count}`, role: "Engineer" }),
      });
      if (!response.ok) throw new Error(`a write answered ${response.status}`);
      confirmed.push(`Write ${count}`);
      // Not waited for, so it lands while a later write is under way.
      if (count === 5) setTimeout(() => process.kill(victim.pid, "SIGKILL"), 50);
    }
  } catch (error) {
    check(confirmed.length >= 5, `the writes before the kill failed: ${error}`);
  }
  const survived = (await command("application list")).applications.map((made) => made.company);
  const lost = confirmed.filter((company) => !survived.includes(company));
  check(lost.length === 0, `kill -9 lost confirmed writes: ${lost.join(", ")}`);
  const stopped = await stopServer();
  check((await command("server stop")).stopped === false, "a second stop found it");
  check((await command("server status")).running === false, "status says it still runs");

  // From PowerShell, with its output piped: the pipe closes when the command ends, not when the
  // server it started does.
  if (windows) {
    const shell = await run(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", "& $env:NODE_EXE $env:CLI profile get"],
      { NODE_EXE: process.execPath, CLI: cli }
    );
    check(shell.code === 0 && shell.stdout.startsWith('{"ok":true'), `PowerShell: ${shell.stderr}`);
    check(shell.ms < 60_000, `PowerShell waited ${Math.round(shell.ms)} ms`);
    check(isRunning(serverInfo()?.pid), "the server ended with the command that started it");
    await stopServer();
  }

  // A data file that can't be read is named and left alone.
  const dataFile = path.join(dataDir, "tailory.db");
  const intact = readFileSync(dataFile);
  const damaged = intact.subarray(0, 5_000);
  writeFileSync(dataFile, damaged);
  await refuses("profile get", "damaged", `can't read ${dataFile}`);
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
  await refuses("profile get", "blocked", "Allow it to listen and connect on 127.0.0.1", sandbox);
  await command("profile get");
  await refuses("profile get", "blocked", "Allow it to listen and connect on 127.0.0.1", sandbox);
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
  await refuses("profile get", "folder", `isn't allowed to write to ${dataDir}`, {
    NODE_OPTIONS: `--require "${readOnly.replaceAll("\\", "/")}"`,
  });

  // Windows has no such mode, and root may write anywhere.
  if (!windows && process.getuid() !== 0) {
    const locked = path.join(work, "locked");
    mkdirSync(locked, { mode: 0o500 });
    const lockedEnv = { XDG_DATA_HOME: locked, HOME: locked };
    await refuses("profile get", "folder", "isn't allowed to write to", lockedEnv);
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
  const told = await tailory(["profile", "get"], olderHome);
  check(told.stderr.includes(path.join(older, "database")), `it said: ${told.stderr}`);
  const again = await tailory(["profile", "get"], olderHome);
  check(again.code === 0 && again.stderr === "", `it said again: ${again.stderr}`);
  await tailory(["server", "stop"], olderHome);

  // Idle: a visible tab keeps it running, also across the computer's sleep. Without one it stops.
  await command("profile get", { TAILORY_IDLE_MS: "2000" });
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

  // ui asks the system opener. Windows' opener would start a real browser, from WSL too.
  if (!windows) {
    const fakeBin = path.join(work, "fake-bin");
    const opened = path.join(work, "opened.txt");
    mkdirSync(fakeBin);
    const opener = path.join(fakeBin, process.platform === "darwin" ? "open" : "xdg-open");
    writeFileSync(opener, `#!/bin/sh\nprintf '%s' "$1" > "${opened}"\n`);
    chmodSync(opener, 0o755);
    await command("ui", { PATH: fakeBin });
    check(readFileSync(opened, "utf8") === url, "ui opened another address");
    if (!existsSync("/mnt/c/Windows")) {
      await refuses("ui", "no-browser", `Open ${url}`, { PATH: path.join(work, "empty") });
    }
    await stopServer();
  }

  // In a terminal it is the same server, but doesn't stop when idle. Commands find it, and it says
  // so when another command stops it.
  const terminal = spawn(process.execPath, [cli, "server", "run"], {
    env: { ...env, TAILORY_IDLE_MS: "300" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let printed = "";
  let notes = "";
  terminal.stdout.on("data", (chunk) => {
    printed += chunk;
  });
  terminal.stderr.on("data", (chunk) => {
    notes += chunk;
  });
  const ended = new Promise((resolve) => terminal.once("close", resolve));
  await waitFor(() => printed.endsWith("\n"), 60_000, "tailory server run didn't start");
  await delay(1_000);
  check((await command("ui --print")).url === url, "tailory ui didn't find it");
  await stopServer();
  check((await ended) === 0, "tailory server run didn't exit with 0");
  check(JSON.parse(printed).data.url === url, `tailory server run printed: ${printed}`);
  check(notes.includes("another tailory command asked"), `it ended without a word: ${notes}`);

  const summary = [
    `### One background server on ${process.platform}`,
    "",
    "| Step | Time |",
    "| --- | --- |",
    `| A command, server running | ${Math.round(again.ms)} ms |`,
    `| A command that starts the server | ${Math.round(told.ms)} ms |`,
    `| tailory server stop | ${Math.round(stopped.ms)} ms |`,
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
