import { chmodSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

import { DEFAULT_PORT, type Reason, type ServerInfo } from "../protocol.ts";

// What the command and the server both need to know about this install and its data folder.

declare const __TAILORY_VERSION__: string;
declare const __TAILORY_BUILD__: string;
export const version = __TAILORY_VERSION__;
export const build = __TAILORY_BUILD__;

/**
 * An error the person or agent can act on. `action` is the next step, with any command to run in
 * backticks.
 */
export class Problem extends Error {
  readonly reason: Reason;
  readonly action: string;
  constructor(reason: Reason, message: string, action: string) {
    super(message);
    this.name = "Problem";
    this.reason = reason;
    this.action = action;
  }
}

export type Config = {
  port: number;
  /** Whether someone asked for that port. */
  portAsked: boolean;
  /** Absolute path of the data folder: the database, server.json and the log. */
  dataDir: string;
};

export type Env = Record<string, string | undefined>;

/**
 * Standard per-user data folder for Tailory:
 * - Linux and other Unix: `$XDG_DATA_HOME/tailory` if absolute, otherwise `~/.local/share/tailory`
 * - macOS: `~/Library/Application Support/Tailory`
 * - Windows: `%LOCALAPPDATA%\Tailory`, falling back to `~/AppData/Local/Tailory`
 */
export const standardDataDir = (platform: NodeJS.Platform, env: Env, home: string): string => {
  if (platform === "darwin") {
    return path.posix.join(home, "Library", "Application Support", "Tailory");
  }
  if (platform === "win32") {
    const localAppData = env.LOCALAPPDATA?.trim();
    const base = localAppData || path.win32.join(home, "AppData", "Local");
    return path.win32.join(base, "Tailory");
  }
  const xdgDataHome = env.XDG_DATA_HOME;
  const base =
    xdgDataHome && path.posix.isAbsolute(xdgDataHome)
      ? xdgDataHome
      : path.posix.join(home, ".local", "share");
  return path.posix.join(base, "tailory");
};

const parsePort = (value: string | undefined): number => {
  const text = value?.trim();
  if (!text) return DEFAULT_PORT;
  const port = Number(text);
  if (!/^\d+$/.test(text) || port > 65535) {
    throw new Problem(
      "usage",
      `The port must be a whole number from 0 to 65535, not ${text}.`,
      "Change --port, or PORT in the environment."
    );
  }
  return port;
};

/** Reads the settings from the environment, with the --port flag over PORT. */
export const resolveConfig = (env: Env, flags: { port?: string } = {}): Config => {
  const port = flags.port ?? env.PORT;
  return {
    port: parsePort(port),
    portAsked: Boolean(port?.trim()),
    dataDir: standardDataDir(process.platform, env, homedir()),
  };
};

/** Creates the data folder, and keeps other accounts on this computer out of it. */
export const prepareDataDir = (dataDir: string) => {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  chmodSync(dataDir, 0o700);
};

export const databaseFile = (dataDir: string) => path.join(dataDir, "tailory.db");
export const serverFile = (dataDir: string) => path.join(dataDir, "server.json");
/** What the background server printed, such as why it couldn't start. */
export const logFile = (dataDir: string) => path.join(dataDir, "tailory.log");

/** What to tell the person about a data folder the system won't write to, or null. */
export const explainFolderError = (error: unknown, dataDir: string): Problem | null => {
  const { code = "" } = error as NodeJS.ErrnoException;
  if (code === "ENOSPC") {
    return new Problem(
      "disk-full",
      `The disk is full, so Tailory can't save to ${dataDir}.`,
      "Free some space, then try again."
    );
  }
  if (["EACCES", "EPERM", "EROFS"].includes(code)) {
    return new Problem(
      "folder",
      `Tailory isn't allowed to write to ${dataDir}.`,
      "Check that the folder and the files in it belong to your account and aren't read-only."
    );
  }
  return null;
};

/** The folders earlier builds kept their database in. */
const OLDER_DATA = ["database", "pglite"];

/**
 * What to tell the person when this folder holds an earlier build's data and Tailory is about to
 * start empty beside it. Null once `tailory.db` exists, so they are told once.
 */
export const olderDataNotice = (dataDir: string): string | null => {
  if (existsSync(databaseFile(dataDir))) return null;
  const older = OLDER_DATA.map((name) => path.join(dataDir, name)).filter((dir) => existsSync(dir));
  if (older.length === 0) return null;
  return `This Tailory starts empty: it can't read the data an earlier version saved. That data is still in ${older.join(" and ")}, unchanged.`;
};

const isRunning = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

/** The server that server.json names, or null when its process is gone. */
export const readServer = (dataDir: string): ServerInfo | null => {
  try {
    const info: ServerInfo = JSON.parse(readFileSync(serverFile(dataDir), "utf8"));
    // The key and the person's resume go to this address, so it can only be this computer.
    return /^http:\/\/127\.0\.0\.1:\d+$/.test(info.url) && isRunning(info.pid) ? info : null;
  } catch {
    // Missing, or being written or removed right now.
    return null;
  }
};
