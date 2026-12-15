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

export type CliCommand =
  | { kind: "help" }
  | { kind: "version" }
  | { kind: "run"; config: Config }
  | { kind: "ui"; config: Config; open: boolean }
  | { kind: "stop"; config: Config }
  | { kind: "skill"; args: string[] }
  | { kind: "update"; args: string[] };

/** The words that manage Tailory itself rather than run an agent command. */
export const SERVER_COMMANDS = ["ui", "stop", "skill", "update"];

export class ConfigError extends Error {
  override name = "ConfigError";
}

export const USAGE = `Usage: tailory [options]
       tailory ui [--open] [options]
       tailory stop
       tailory skill install|remove|status [--json]
       tailory update [--channel dev|stable] [--check] [--json]
       tailory <command> [--input <json>]

tailory starts Tailory on this computer, in this terminal, and prints its address.
tailory ui starts it in the background, or finds the one already running, prints its address and
returns. --open also opens it in your browser. tailory stop stops a Tailory started by tailory ui.
tailory skill installs the agent skill bundled with this package. tailory update updates a global
npm install of Tailory.
Agents on this computer use the commands below.

Options:
  -p, --port <port>  Port to listen on (default ${DEFAULT_PORT}, env PORT)
      --open         With ui: open the address in your browser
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
  // `skill` and `update` carry their own flags, parsed by their own commands.
  const [head] = argv;
  if (head === "skill" || head === "update") return { kind: head, args: argv.slice(1) };
  let values: { port?: string; open?: boolean; help?: boolean; version?: boolean };
  let positionals: string[];
  try {
    ({ values, positionals } = parseArgs({
      args: argv,
      strict: true,
      allowPositionals: true,
      options: {
        port: { type: "string", short: "p" },
        open: { type: "boolean" },
        help: { type: "boolean", short: "h" },
        version: { type: "boolean", short: "v" },
      },
    }));
  } catch (error) {
    throw new ConfigError((error as Error).message);
  }
  const [command, ...extra] = positionals;
  if (extra.length > 0 || (command !== undefined && !SERVER_COMMANDS.includes(command))) {
    throw new ConfigError(`Unexpected argument ${extra[0] ?? command}`);
  }
  if (values.help) return { kind: "help" };
  if (values.version) return { kind: "version" };
  if (values.open && command !== "ui") throw new ConfigError("--open works with tailory ui only");
  if (command === "stop" && values.port !== undefined) {
    throw new ConfigError("tailory stop finds the running Tailory itself; it takes no --port");
  }
  const config = resolveConfig(env, { port: values.port });
  if (command === "ui") return { kind: "ui", config, open: values.open ?? false };
  if (command === "stop") return { kind: "stop", config };
  return { kind: "run", config };
};
