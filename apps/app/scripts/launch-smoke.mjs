// Installs the packed app in an empty folder and checks `tailory ui` and `tailory stop` the way a
// person and an agent use them: start in the background and get the terminal back, find the same
// Tailory again, stop it, refuse a busy port, stop when idle, and leave a Tailory started in a
// terminal alone. Every path is a fresh temporary folder: no real data folder or browser.
//
//   node apps/app/scripts/launch-smoke.mjs [--tarball <absolute path>]

import { execFile, execFileSync, spawn } from "node:child_process";
import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { request } from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";

import { findTarball } from "./pack.mjs";

const windows = process.platform === "win32";

const check = (condition, message) => {
  if (!condition) throw new Error(`Launch smoke test failed: ${message}`);
};

/** A request with an explicit Host, which fetch() doesn't let callers set. */
const send = (url, { method = "GET", headers = {} } = {}) =>
  new Promise((resolve, reject) => {
    const req = request(url, { method, headers }, (res) => {
      res.resume();
      res.on("end", () => resolve(res.statusCode));
    });
    req.on("error", reject);
    req.end();
  });

const answers = async (url) => {
  try {
    return (await send(`${url}/presence`, { method: "POST" })) === 204;
  } catch {
    return false;
  }
};

const waitFor = async (condition, ms, message) => {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (await condition()) return;
    await delay(100);
  }
  check(false, message);
};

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
delete env.PORT;
delete env.npm_command;
let bin;
let dataDir;

/** Runs `tailory <args>` to the end and returns what it printed. */
const tailory = (args, extraEnv = {}) =>
  new Promise((resolve) => {
    const started = performance.now();
    execFile(
      process.execPath,
      [bin, ...args],
      { env: { ...env, ...extraEnv }, encoding: "utf8", timeout: 90_000 },
      (error, stdout, stderr) =>
        resolve({
          code: error ? (typeof error.code === "number" ? error.code : -1) : 0,
          stdout,
          stderr,
          ms: performance.now() - started,
        })
    );
  });

const urlOf = (output) => output.match(/running at (http:\/\/\S+)/)?.[1];
const serverJson = () => path.join(dataDir, "server.json");
/** Whether a process has the data folder's database open. */
const dataInUse = () => {
  let db;
  try {
    db = new DatabaseSync(path.join(dataDir, "tailory.db"), { readOnly: true });
    db.exec("PRAGMA schema_version");
    return false;
  } catch (error) {
    if (error.errcode === 5) return true;
    throw error;
  } finally {
    db?.close();
  }
};
const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};

try {
  const tarball = findTarball();
  const project = path.join(work, "project");
  mkdirSync(project);
  mkdirSync(home);
  writeFileSync(path.join(project, "package.json"), '{ "private": true }\n');
  execFileSync(
    "npm",
    ["install", "--no-audit", "--no-fund", "--cache", path.join(work, "npm-cache"), tarball],
    { cwd: project, stdio: ["ignore", "ignore", "inherit"], shell: windows }
  );
  bin = path.join(project, "node_modules", "tailory", "bin", "tailory.mjs");

  // Start in the background. The command returns once Tailory answers, with the address.
  const first = await tailory(["ui", "--port", "0"]);
  check(first.code === 0, `tailory ui exited with ${first.code}: ${first.stderr}`);
  const url = urlOf(first.stdout);
  check(url, `tailory ui printed no address: ${first.stdout}`);
  dataDir = first.stdout.match(/^Data: (.+)$/m)?.[1]?.trim();
  check(dataDir?.startsWith(work), `the data folder ${dataDir} is outside the test folder`);
  check(first.stdout.includes("stop"), "tailory ui doesn't say how to stop it");
  const info = readJson(serverJson());
  check(info?.background === true, "server.json doesn't mark the background Tailory");
  check(!first.stdout.includes(info.key), "tailory ui printed the key");
  check((await send(url)) === 200, "the background Tailory doesn't serve the app");

  // The loopback check covers the new paths too.
  for (const target of ["/presence", "/stop"]) {
    const status = await send(`${url}${target}`, {
      method: "POST",
      headers: { host: "evil.example" },
    });
    check(status === 403, `POST ${target} with a foreign Host answered ${status}`);
  }
  check((await send(`${url}/stop`, { method: "POST" })) === 403, "/stop answered without the key");

  // Again: the same Tailory, at once.
  const again = await tailory(["ui", "--port", "0"]);
  check(again.code === 0 && urlOf(again.stdout) === url, `a second tailory ui: ${again.stdout}`);
  check(readJson(serverJson())?.pid === info.pid, "a second tailory ui started another Tailory");

  // An agent's commands go to it, downloads included.
  const run = async (name, input) => {
    const result = await tailory([name, "--input", JSON.stringify(input)]);
    check(result.code === 0, `${name} failed: ${result.stderr}`);
    return JSON.parse(result.stdout.slice(result.stdout.indexOf("\n") + 1));
  };
  await run("update-profile", {
    replace: {
      basics: { name: "Launch Smoke" },
      work: [{ name: "Acme", position: "Engineer", highlights: ["Shipped the thing"] }],
    },
  });
  const created = await run("create-application", { company: "Acme", role: "Engineer" });
  const exported = await run("export-resume", { applicationId: created.application.id });
  check((await fetch(exported.url)).status === 200, "the download from the background failed");

  // Starting in a terminal while it runs points at it.
  const foregroundToo = await tailory(["--port", "0"]);
  check(
    foregroundToo.code === 1,
    `tailory beside a background Tailory exited ${foregroundToo.code}`
  );
  check(foregroundToo.stderr.includes(url), `unexpected message: ${foregroundToo.stderr}`);

  // Stop it.
  const stopped = await tailory(["stop"]);
  check(stopped.code === 0, `tailory stop exited with ${stopped.code}: ${stopped.stderr}`);
  check(stopped.stdout.includes("Tailory stopped."), `tailory stop said: ${stopped.stdout}`);
  check(!existsSync(serverJson()), "tailory stop left server.json behind");
  check(!dataInUse(), "Tailory still holds its data after tailory stop");
  check(!(await answers(url)), "Tailory still answers after tailory stop");
  const stoppedAgain = await tailory(["stop"]);
  check(stoppedAgain.code === 0, `a second tailory stop exited with ${stoppedAgain.code}`);

  // With nothing running, commands open the data folder themselves.
  const offline = await run("get-profile", {});
  check(offline.profile.basics.name === "Launch Smoke", "the profile didn't survive the stop");

  // A busy port: an error, and nothing left running.
  const blocker = createServer();
  await new Promise((resolve) => blocker.listen(0, "127.0.0.1", resolve));
  const busyPort = blocker.address().port;
  const busy = await tailory(["ui", "--port", String(busyPort)]);
  blocker.close();
  check(busy.code === 1, `tailory ui on a busy port exited with ${busy.code}`);
  check(busy.stderr.includes(`Port ${busyPort} is already in use`), `said: ${busy.stderr}`);
  check(!existsSync(serverJson()) && !dataInUse(), "a failed start is still running");

  // Two at once: one Tailory, both get its address.
  const pair = await Promise.all([tailory(["ui", "--port", "0"]), tailory(["ui", "--port", "0"])]);
  check(
    pair.every((result) => result.code === 0),
    `two tailory ui at once: ${pair.map((result) => result.stderr).join(" | ")}`
  );
  check(urlOf(pair[0].stdout) === urlOf(pair[1].stdout), "two tailory ui gave two addresses");
  check((await tailory(["stop"])).code === 0, "tailory stop after two starts failed");

  // tailory stop never cuts off work under way. An agent command whose body hasn't fully arrived
  // holds the server, the way a slow save or export would, until the test sends the rest.
  const busyRun = await tailory(["ui", "--port", "0"]);
  const busyUrl = urlOf(busyRun.stdout);
  check(busyRun.code === 0 && busyUrl, `tailory ui for the busy stop: ${busyRun.stderr}`);
  const { key } = readJson(serverJson());
  let finishBody;
  const pending = new Promise((resolve, reject) => {
    const req = request(
      `${busyUrl}/cli/get_profile`,
      {
        method: "POST",
        headers: { "content-type": "application/json", "content-length": 2, "x-tailory-key": key },
      },
      (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          body += chunk;
        });
        res.on("end", () => resolve({ status: res.statusCode, body }));
      }
    );
    req.on("error", reject);
    req.write("{");
    finishBody = () => req.end("}");
  });
  await delay(300);
  const busyStop = await tailory(["stop"]);
  check(busyStop.code === 0, `tailory stop with work under way exited ${busyStop.code}`);
  check(busyStop.stdout.includes("under way"), `tailory stop said: ${busyStop.stdout}`);
  // It returns once Tailory says work is under way, not after waiting for the data folder.
  check(busyStop.ms < 5_000, `tailory stop with work under way took ${Math.round(busyStop.ms)} ms`);
  check(dataInUse(), "Tailory let go of its data before the work under way finished");
  check(
    (await send(`${busyUrl}/presence`, { method: "POST" })) === 503,
    "a stopping Tailory took new work"
  );
  const whileStopping = await tailory(["ui", "--port", "0"]);
  check(whileStopping.code === 1, `tailory ui while stopping exited ${whileStopping.code}`);
  check(whileStopping.stderr.includes("stopping"), `tailory ui said: ${whileStopping.stderr}`);
  finishBody();
  const finished = await pending;
  check(finished.status === 200, `the request under way answered ${finished.status}`);
  check(finished.body.includes("Launch Smoke"), "the request under way lost its answer");
  await waitFor(
    () => !existsSync(serverJson()) && !dataInUse(),
    15_000,
    "Tailory didn't stop after the work under way finished"
  );

  // Killed in the middle of a run of writes, Tailory has everything it confirmed, and the next
  // command works at once.
  const doomed = await tailory(["ui", "--port", "0"]);
  check(doomed.code === 0, `tailory ui before the kill: ${doomed.stderr}`);
  const victim = readJson(serverJson());
  const confirmed = [];
  try {
    for (let count = 1; ; count++) {
      const company = `Company ${count}`;
      const response = await fetch(`${victim.url}/cli/create_application`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-tailory-key": victim.key },
        body: JSON.stringify({ company, role: "Engineer" }),
      });
      if (!response.ok) throw new Error(`create_application answered ${response.status}`);
      confirmed.push(company);
      // Not waited for, so it lands while a later write is under way.
      if (count === 5) setTimeout(() => process.kill(victim.pid, "SIGKILL"), 50);
    }
  } catch (error) {
    check(confirmed.length >= 5, `the writes before the kill failed: ${error}`);
  }
  const survived = await run("list-applications", {});
  const companies = survived.applications.map((application) => application.company);
  const lost = confirmed.filter((company) => !companies.includes(company));
  check(lost.length === 0, `kill -9 lost confirmed writes: ${lost.join(", ")}`);

  // A data file that can't be read is named and left alone, from a start and from a command.
  const dataFile = path.join(dataDir, "tailory.db");
  const intact = readFileSync(dataFile);
  const damaged = intact.subarray(0, 5_000);
  writeFileSync(dataFile, damaged);
  for (const args of [["ui", "--port", "0"], ["get-profile"]]) {
    const result = await tailory(args);
    check(result.code === 1, `tailory ${args[0]} on a damaged file exited ${result.code}`);
    check(
      result.stderr.includes(`can't read ${dataFile}`) && !result.stderr.includes("    at "),
      `tailory ${args[0]} on a damaged file said: ${result.stderr}`
    );
  }
  check(readFileSync(dataFile).equals(damaged), "Tailory changed a data file it can't read");
  writeFileSync(dataFile, intact);

  // Idle: an open tab keeps it running; with nothing using it, it stops by itself.
  const idle = await tailory(["ui", "--port", "0"], { TAILORY_IDLE_MS: "3000" });
  const idleUrl = urlOf(idle.stdout);
  check(idle.code === 0 && idleUrl, `tailory ui for the idle check: ${idle.stderr}`);
  for (let second = 0; second < 8; second++) {
    check(await answers(idleUrl), "the background Tailory stopped while a tab was checking in");
    await delay(1_000);
  }
  await waitFor(
    () => !existsSync(serverJson()) && !dataInUse(),
    20_000,
    "the background Tailory didn't stop when idle"
  );
  check(!(await answers(idleUrl)), "the idle Tailory still answers");

  // --open asks the system opener, and a missing opener is no failure. Windows' opener would
  // start a real browser, so the unit tests cover it there.
  if (!windows) {
    const fakeBin = path.join(work, "fake-bin");
    const opened = path.join(work, "opened.txt");
    mkdirSync(fakeBin);
    const opener = path.join(fakeBin, process.platform === "darwin" ? "open" : "xdg-open");
    writeFileSync(opener, `#!/bin/sh\nprintf '%s' "$1" > "${opened}"\n`);
    chmodSync(opener, 0o755);
    const withOpen = await tailory(["ui", "--open", "--port", "0"], { PATH: fakeBin });
    check(withOpen.code === 0, `tailory ui --open exited with ${withOpen.code}`);
    await waitFor(() => existsSync(opened), 5_000, "tailory ui --open ran no opener");
    check(readFileSync(opened, "utf8") === urlOf(withOpen.stdout), "--open opened another URL");

    const noOpener = await tailory(["ui", "--open"], { PATH: path.join(work, "empty") });
    check(noOpener.code === 0, `tailory ui --open without an opener exited ${noOpener.code}`);
    check(noOpener.stderr.includes("Couldn't open a browser"), `said: ${noOpener.stderr}`);
    check((await tailory(["stop"])).code === 0, "tailory stop after --open failed");
  }

  // A Tailory in a terminal: tailory ui finds it, tailory stop leaves it to Ctrl+C.
  const foreground = spawn(process.execPath, [bin, "--port", "0"], {
    env,
    stdio: ["ignore", "pipe", "inherit"],
  });
  let foregroundOut = "";
  foreground.stdout.on("data", (chunk) => {
    foregroundOut += chunk;
  });
  await waitFor(() => urlOf(foregroundOut), 60_000, "tailory in a terminal didn't start");
  const found = await tailory(["ui"]);
  check(found.code === 0 && urlOf(found.stdout) === urlOf(foregroundOut), "ui missed it");
  check(found.stdout.includes("Ctrl+C"), `tailory ui said: ${found.stdout}`);
  const refused = await tailory(["stop"]);
  check(refused.code === 1, `tailory stop on a terminal Tailory exited ${refused.code}`);
  check(await answers(urlOf(foregroundOut)), "tailory stop stopped a Tailory in a terminal");
  foreground.kill();
  await new Promise((resolve) => foreground.once("exit", resolve));

  const s = (ms) => `${(ms / 1000).toFixed(1)} s`;
  const summary = [
    `### tailory ui on ${process.platform}`,
    "",
    "| Step | Time |",
    "| --- | --- |",
    `| tailory ui, first start (creates the database) | ${s(first.ms)} |`,
    `| tailory ui, already running | ${s(again.ms)} |`,
    `| tailory stop | ${s(stopped.ms)} |`,
    `| tailory stop with a request under way | ${s(busyStop.ms)} |`,
    "",
  ].join("\n");
  console.log(summary);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
  console.log("Launch smoke test passed.");
} finally {
  // Whatever is still running from this test goes.
  const pid = dataDir && readJson(serverJson())?.pid;
  if (pid) {
    try {
      process.kill(pid);
    } catch {}
  }
  await delay(500);
  rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}
