import { type ChildProcess, spawn } from "node:child_process";
import { closeSync, openSync, readFileSync, writeSync } from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import { PRESENCE_PATH } from "../lib/presence";
import { AGENT_KEY_HEADER, runningServer, SERVER_PID_HEADER, type ServerInfo } from "./agent-cli";
import type { Config } from "./config";
import { explainDataError, isDatabaseOpen, olderDataNotice, prepareDataDir } from "./db";
import { IDLE_EXIT_MS, STOP_PATH } from "./lifecycle";

// `tailory ui` starts Tailory in the background, or finds the one already serving this data
// folder, prints its address and returns. `tailory stop` stops a background Tailory.
//
// There is no daemon manager: the background Tailory is the ordinary server with the data folder's
// database open, announced in server.json like one started in a terminal. It stops on `tailory stop`, which
// asks it over loopback with the key from server.json rather than signalling a pid that may have
// been reused, or by itself when nothing uses it (src/server/lifecycle.ts).
//
// Nothing here trusts server.json alone. It must have the shape Tailory writes, name a process
// on this computer while the data folder's database is open (runningServer), and that process must
// answer a check-in carrying its key with its own pid. Only then does `tailory ui` print or open
// its address, or `tailory stop` ask it to stop. Requests never follow redirects, so the key goes
// to 127.0.0.1:<port> and nowhere else.

/** Set in the environment of a Tailory that `tailory ui` started. */
export const BACKGROUND_ENV = "TAILORY_BACKGROUND";

/** What a background Tailory prints, kept for when it fails to start. Rewritten on each start. */
export const logFile = (dataDir: string) => path.join(dataDir, "tailory.log");

type Io = { out: (line: string) => void; err: (line: string) => void };

/** The process `tailory ui` started, as much of it as the wait needs. */
export type Launched = Pick<ChildProcess, "pid" | "once" | "off" | "unref">;

export type UiOptions = {
  /** Starts a background Tailory. */
  launch: () => Launched;
  /** Asks the system to open a URL in the browser; resolves false when it can't. */
  openUrl?: (url: string) => Promise<boolean>;
  /** How to run `tailory` the way the person started it, for the hints. */
  command: string;
  timeoutMs?: number;
};

/** What the Tailory named in server.json says when asked who it is. */
type Reply = "here" | "stopping" | "absent";

const ask = async (info: ServerInfo): Promise<Reply> => {
  try {
    const response = await fetch(new URL(PRESENCE_PATH, info.url), {
      method: "POST",
      headers: { [AGENT_KEY_HEADER]: info.key },
      redirect: "error",
      signal: AbortSignal.timeout(2_000),
    });
    await response.body?.cancel();
    if (response.headers.get(SERVER_PID_HEADER) !== String(info.pid)) return "absent";
    if (response.status === 503) return "stopping";
    return response.status === 204 ? "here" : "absent";
  } catch {
    return "absent";
  }
};

const readLog = (dataDir: string) => {
  try {
    return readFileSync(logFile(dataDir), "utf8").trim();
  } catch {
    return "";
  }
};

type Found = { info: ServerInfo; started: boolean } | { error: string };

const stoppingError = (command: string) =>
  `Tailory is stopping once the work under way is done. Run ${command} ui again in a moment.`;

/** Finds the running Tailory, or starts one and waits until it answers. */
const ensureServer = async (config: Config, options: UiOptions): Promise<Found> => {
  const existing = runningServer(config.dataDir);
  if (existing) {
    const reply = await ask(existing);
    if (reply === "here") return { info: existing, started: false };
    if (reply === "stopping") return { error: stoppingError(options.command) };
    return {
      error: `A Tailory (process ${existing.pid}) is using ${config.dataDir} but doesn't answer at ${existing.url}. Run ${options.command} ui again in a moment, and check that nothing blocks connections to 127.0.0.1.`,
    };
  }

  let child: Launched;
  try {
    child = options.launch();
  } catch (error) {
    const problem = explainDataError(error, config.dataDir);
    if (!problem) throw error;
    return { error: problem.message };
  }
  let exited = false;
  let launchError: Error | undefined;
  const onExit = () => {
    exited = true;
  };
  const onError = (error: Error) => {
    launchError = error;
    exited = true;
  };
  child.once("exit", onExit);
  child.once("error", onError);
  try {
    const timeoutMs = options.timeoutMs ?? 60_000;
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const info = runningServer(config.dataDir);
      const reply = info ? await ask(info) : "absent";
      if (info && reply === "here") return { info, started: info.pid === child.pid };
      if (reply === "stopping") return { error: stoppingError(options.command) };
      // Another Tailory may have taken the folder first, as when two `tailory ui` run at once.
      // Wait for it to answer; otherwise the start failed, and the log says why.
      if (exited && !isDatabaseOpen(config.dataDir)) {
        if (launchError) return { error: `Tailory could not start: ${launchError.message}` };
        return { error: readLog(config.dataDir) || "Tailory stopped as it started." };
      }
      await delay(100);
    }
    return {
      error: `Tailory hasn't answered after ${Math.round(timeoutMs / 1000)} s. Run ${options.command} ui again in a moment. If it still fails, see ${logFile(config.dataDir)}.`,
    };
  } finally {
    child.off("exit", onExit);
    child.off("error", onError);
    // `tailory ui` returns while the background Tailory keeps running.
    child.unref();
  }
};

/** `tailory ui [--open]`. Resolves with the exit code. */
export const runUi = async (
  config: Config,
  open: boolean,
  io: Io,
  options: UiOptions
): Promise<number> => {
  const notice = olderDataNotice(config.dataDir);
  const found = await ensureServer(config, options);
  if ("error" in found) {
    io.err(found.error);
    return 1;
  }
  const { info } = found;
  io.out(`Tailory is running at ${info.url}`);
  io.out(`Data: ${config.dataDir}`);
  if (notice) io.out(notice);
  io.out(
    info.background
      ? `It runs in the background until you run ${options.command} stop, or until nothing uses it for ${IDLE_EXIT_MS / 60_000} minutes.`
      : "It runs in another terminal. Press Ctrl+C there to stop it."
  );
  if (open && !(await (options.openUrl ?? openInBrowser)(info.url))) {
    io.err("Couldn't open a browser. Open the address above.");
  }
  return 0;
};

/**
 * Asks the system to open `url`. Waits a moment for the opener to fail, but not for the browser:
 * some openers stay until the browser they started quits.
 */
export const openInBrowser = (
  url: string,
  platform: NodeJS.Platform = process.platform,
  run: typeof spawn = spawn
): Promise<boolean> =>
  new Promise((resolve) => {
    const [command, args] =
      platform === "win32"
        ? ["rundll32.exe", ["url.dll,FileProtocolHandler", url]]
        : platform === "darwin"
          ? ["open", [url]]
          : ["xdg-open", [url]];
    let child: ChildProcess;
    try {
      child = run(command, args, { stdio: "ignore", windowsHide: true });
    } catch {
      resolve(false);
      return;
    }
    const done = (opened: boolean) => {
      clearTimeout(timer);
      child.removeAllListeners("error");
      child.removeAllListeners("exit");
      child.unref();
      resolve(opened);
    };
    const timer = setTimeout(() => done(true), 2_000);
    child.once("error", () => done(false));
    child.once("exit", (code) => done(code === 0));
  });

/** `tailory stop`. Resolves with the exit code. */
export const runStop = async (
  config: Config,
  io: Io,
  options: { timeoutMs?: number } = {}
): Promise<number> => {
  const info = runningServer(config.dataDir);
  if (!info) {
    io.out("Tailory isn't running.");
    return 0;
  }
  if (!info.background) {
    io.err("Tailory is running in a terminal. Press Ctrl+C there to stop it.");
    return 1;
  }
  const reply = await ask(info);
  if (reply === "stopping") {
    io.out("Tailory is already stopping.");
    return 0;
  }
  if (reply === "absent") {
    io.err(`Tailory doesn't answer at ${info.url}, so it can't be asked to stop. Try again.`);
    return 1;
  }
  let waiting: number;
  try {
    const response = await fetch(new URL(STOP_PATH, info.url), {
      method: "POST",
      headers: { [AGENT_KEY_HEADER]: info.key },
      redirect: "error",
      signal: AbortSignal.timeout(5_000),
    });
    if (response.status !== 202) throw new Error(`it answered ${response.status}`);
    waiting = Number(((await response.json()) as { waiting?: unknown }).waiting) || 0;
  } catch (error) {
    io.err(`Tailory at ${info.url} didn't stop: ${(error as Error).message}. Try again.`);
    return 1;
  }
  const finishing = "Tailory stops once the work under way, such as a save or an export, is done.";
  if (waiting > 0) {
    io.out(finishing);
    return 0;
  }
  // It has said yes. Wait until it lets go of the data folder, so a new start works at once.
  const deadline = Date.now() + (options.timeoutMs ?? 15_000);
  while (Date.now() < deadline) {
    if (!isDatabaseOpen(config.dataDir)) {
      io.out("Tailory stopped.");
      return 0;
    }
    await delay(100);
  }
  io.out(finishing);
  return 0;
};

/** Starts `bin` as a background Tailory, its output going to the log in the data folder. */
export const launchBackground = (
  bin: string,
  config: Config,
  env: Record<string, string | undefined>
): ChildProcess => {
  prepareDataDir(config.dataDir);
  const log = openSync(logFile(config.dataDir), "w", 0o600);
  try {
    // On a full disk this fails here, where it can be said. The new process could only log it.
    writeSync(log, "\n");
    return spawn(process.execPath, [bin, "--port", String(config.port)], {
      // Its own process group, so closing the terminal or pressing Ctrl+C in it leaves it be.
      detached: true,
      stdio: ["ignore", log, log],
      windowsHide: true,
      // Not the terminal's folder: on Windows a running process keeps its folder from being deleted.
      cwd: config.dataDir,
      env: { ...env, [BACKGROUND_ENV]: "1" },
    });
  } finally {
    closeSync(log);
  }
};
