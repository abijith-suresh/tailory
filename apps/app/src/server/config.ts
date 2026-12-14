import { homedir } from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";

// Everything `tailory` reads from its flags and environment. Tailory has no sign-in, so it only
// ever listens on loopback.

export const DEFAULT_PORT = 4413;

/** The only address Tailory binds to. */
export const HOST = "127.0.0.1";

export type Config = {
  port: number;
  /** Absolute path of the data folder: the database, the lock and server.json. */
  dataDir: string;
};

export type CliCommand = { kind: "help" } | { kind: "version" } | { kind: "run"; config: Config };

export class ConfigError extends Error {
  override name = "ConfigError";
}

export const USAGE = `Usage: tailory [options]
       tailory <command> [--input <json>]

Starts Tailory on this computer and prints its address. Agents on this computer use the
commands below.

Options:
  -p, --port <port>  Port to listen on (default ${DEFAULT_PORT}, env PORT)
  -h, --help         Show this help
  -v, --version      Show the version
`;

type Env = Record<string, string | undefined>;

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
    throw new ConfigError(`--port / PORT: must be a whole number from 0 to 65535, not ${text}`);
  }
  return port;
};

/** Reads the settings from the environment, with the --port flag over PORT. */
export const resolveConfig = (env: Env, flags: { port?: string } = {}): Config => ({
  port: parsePort(flags.port ?? env.PORT),
  dataDir: standardDataDir(process.platform, env, homedir()),
});

/** Parses `tailory` arguments into what to do. Throws ConfigError on bad flags or settings. */
export const parseCommand = (argv: string[], env: Env): CliCommand => {
  let values: { port?: string; help?: boolean; version?: boolean };
  try {
    ({ values } = parseArgs({
      args: argv,
      strict: true,
      allowPositionals: false,
      options: {
        port: { type: "string", short: "p" },
        help: { type: "boolean", short: "h" },
        version: { type: "boolean", short: "v" },
      },
    }));
  } catch (error) {
    throw new ConfigError((error as Error).message);
  }
  if (values.help) return { kind: "help" };
  if (values.version) return { kind: "version" };
  return { kind: "run", config: resolveConfig(env, { port: values.port }) };
};
