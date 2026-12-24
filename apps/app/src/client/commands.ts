import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { parseArgs } from "node:util";

import {
  AGENT_PATH,
  DEFAULT_PORT,
  IDLE_MS,
  OPERATIONS,
  type Operation,
  PRESENCE_PATH,
  type Reply,
} from "../protocol";
import { localCommand } from "../shared/agent-prompt";
import {
  build,
  type Config,
  type Env,
  olderDataNotice,
  Problem,
  readServer,
  resolveConfig,
  standardDataDir,
  UsageProblem,
  version,
} from "../shared/runtime";
import { BACKGROUND_ENV, call, stopServer, system32 } from "./connect";
import { offerSkillInstall, runSkillCommand } from "./skill";
import { runUpdateCommand } from "./update";

// What each `tailory` command does. Agents' commands are sent to the server as they are.

const USAGE = `Usage: tailory [options]
       tailory ui [--open] [options]
       tailory stop
       tailory skill install|remove|status [--json]
       tailory update [--channel dev|stable] [--check] [--json]
       tailory <command> [--input <json>]

tailory starts Tailory on this computer, in this terminal, and prints its address.
tailory ui starts it in the background, or finds the one already running, prints its address and
returns. --open also opens it in your browser. tailory stop stops it.
tailory skill installs the agent skill bundled with this package. tailory update updates a global
npm install of Tailory.
Agents on this computer use the commands below, which start Tailory in the background if needed.

Options:
  -p, --port <port>  Port to listen on (default ${DEFAULT_PORT}, env PORT)
      --open         With ui: open the address in your browser
  -h, --help         Show this help
  -v, --version      Show the version
`;

type Output = { out: (line: string) => void; err: (line: string) => void };

/** The parts of dist/server/main.js this command loads: to print help, or to be the server. */
type ServerModule = {
  help: (tool?: string) => Promise<string | undefined>;
  serve: (
    config: Config,
    options: { background: boolean; idleMs?: number }
  ) => Promise<"started" | "already running">;
};
const loadServer = (): Promise<ServerModule> =>
  import(/* @vite-ignore */ new URL("./server/main.js", import.meta.url).href);

/**
 * The agent's name for the change log, from the environment its shell runs in. TAILORY_AGENT
 * names it outright.
 */
export const agentName = (env: Env): string => {
  const named = env.TAILORY_AGENT?.trim();
  if (named) return named;
  if (env.CLAUDECODE) return "Claude Code";
  if (env.CODEX_SANDBOX || env.CODEX_THREAD_ID) return "Codex";
  if (env.GEMINI_CLI) return "Gemini CLI";
  if (env.CURSOR_AGENT) return "Cursor";
  return "Tailory CLI";
};

/** get_profile is typed as get-profile on the command line; either spelling works. */
const operationOf = (command: string): Operation => {
  const operation = OPERATIONS.find((name) => name === command.replaceAll("-", "_"));
  if (operation) return operation;
  throw new UsageProblem(`There is no command ${command}. Run tailory help for the list.`);
};

const readInput = (value: string): string => {
  let text = value;
  if (value === "-" || value.startsWith("@")) {
    const file = value === "-" ? 0 : value.slice(1);
    try {
      text = readFileSync(file, "utf8");
    } catch (error) {
      const missing = (error as NodeJS.ErrnoException).code === "ENOENT";
      throw new Problem(
        `Can't read ${file || "the input"}: ${missing ? "there is no such file" : (error as Error).message}.`
      );
    }
  }
  try {
    JSON.parse(text);
  } catch (error) {
    throw new Problem(`The input isn't valid JSON: ${(error as Error).message}`);
  }
  return text;
};

const parseInput = (command: string, args: string[]): string => {
  let input = "{}";
  for (let index = 0; index < args.length; index++) {
    const arg = args[index] as string;
    if (arg === "--input" || arg === "-i") {
      const value = args[++index];
      if (value === undefined) throw new UsageProblem(`${arg} needs a value.`);
      input = value;
    } else if (arg.startsWith("--input=")) {
      input = arg.slice("--input=".length);
    } else {
      throw new UsageProblem(`Unknown option ${arg}. Run tailory help ${command}.`);
    }
  }
  return input;
};

const noteOlderData = ({ dataDir }: Config, { err }: Output) => {
  const notice = olderDataNotice(dataDir);
  if (notice) err(notice);
};

/** `tailory <command> [--input <json>]`. Returns what it prints. */
const runOperation = async (
  command: string,
  args: string[],
  env: Env,
  output: Output
): Promise<string> => {
  const target = `${AGENT_PATH}${operationOf(command)}`;
  const input = parseInput(command, args);
  const config = resolveConfig(env);
  const text = readInput(input);
  noteOlderData(config, output);
  const answer = await call(config, target, text, agentName(env));
  const reply: Reply = JSON.parse(answer.body);
  if ("error" in reply) throw new Problem(reply.error);
  return reply.text;
};

/** Asks the system to open `url`. Some openers become the browser, so still running is success. */
const openInBrowser = (url: string): Promise<boolean> => {
  const [command, args] =
    process.platform === "win32"
      ? [system32("rundll32.exe"), ["url.dll,FileProtocolHandler", url]]
      : [process.platform === "darwin" ? "open" : "xdg-open", [url]];
  return new Promise((resolve) => {
    const { spawn } = process.getBuiltinModule("node:child_process");
    const opener = spawn(command, args, {
      stdio: "ignore",
      windowsHide: true,
      // Its own process group, so the browser survives whatever ends this command's group.
      detached: process.platform !== "win32",
    });
    opener.unref();
    const timer = setTimeout(resolve, 1_500, true);
    const settle = (opened: boolean) => {
      clearTimeout(timer);
      resolve(opened);
    };
    opener.once("error", () => settle(false));
    opener.once("exit", (code) => settle(code === 0));
  });
};

const runUi = async (config: Config, open: boolean, env: Env, { out, err }: Output) => {
  const { url } = await call(config, PRESENCE_PATH);
  out(`Tailory is running at ${url}`);
  out(`Data: ${config.dataDir}`);
  out(
    `Stop it with ${localCommand(env, version)} stop. In the background, it also stops when nothing has used it for ${IDLE_MS / 60_000} minutes.`
  );
  if (open && !(await openInBrowser(url))) {
    err("Couldn't open a browser. Open the address above.");
  }
};

const runStop = async (config: Config, { out }: Output) => {
  const stopped = await stopServer(config);
  if (!stopped) return out("Tailory isn't running.");
  out(
    stopped.unfinished
      ? `Tailory stopped, but ${stopped.unfinished} request(s) took too long and were cut off.`
      : "Tailory stopped."
  );
};

/** `tailory`: the server, here. In the background it is the same process without a terminal. */
const runServer = async (config: Config, env: Env, { out }: Output) => {
  const reasonFile = env[BACKGROUND_ENV];
  try {
    const running = readServer(config.dataDir);
    if (running && running.build !== build) await stopServer(config);
    // Solid picks its code by this as it loads.
    process.env.NODE_ENV ??= "production";
    const { serve } = await loadServer();
    // TAILORY_IDLE_MS shortens the wait for the packed-app tests.
    const idleMs = Number(env.TAILORY_IDLE_MS) || undefined;
    if ((await serve(config, { background: reasonFile !== undefined, idleMs })) === "started")
      return;
  } catch (error) {
    // The command that started this process reads the reason there.
    if (reasonFile) writeFileSync(reasonFile, (error as Error).message, { mode: 0o600 });
    throw error;
  }
  const url = readServer(config.dataDir)?.url;
  out(
    `Tailory is already running${url ? ` at ${url}` : ""}. Open that address, or stop it with ${localCommand(env, version)} stop.`
  );
};

const runHelp = async (topic: string | undefined, { out }: Output) => {
  const { help } = await loadServer();
  out(topic ? ((await help(operationOf(topic))) as string) : `${USAGE}\n${await help()}`);
};

const parseOptions = (args: string[]) =>
  parseArgs({
    args,
    allowPositionals: true,
    options: {
      port: { type: "string", short: "p" },
      open: { type: "boolean" },
      help: { type: "boolean", short: "h" },
      version: { type: "boolean", short: "v" },
    },
  });

/** `tailory [ui|stop] [options]`. */
const runOwnCommand = async (argv: string[], env: Env, output: Output) => {
  let parsed: ReturnType<typeof parseOptions>;
  try {
    parsed = parseOptions(argv);
  } catch (error) {
    throw new UsageProblem((error as Error).message);
  }
  const { values, positionals } = parsed;
  const [command, ...extra] = positionals;
  if (extra.length > 0) throw new UsageProblem(`Unexpected argument ${extra[0]}`);
  if (values.help) return output.out(USAGE);
  if (values.version) return output.out(version);
  if (values.open && command !== "ui") throw new UsageProblem("--open works with tailory ui only");
  const config = resolveConfig(env, { port: values.port });
  if (command === "stop") {
    if (values.port !== undefined) {
      throw new UsageProblem("tailory stop finds the running Tailory itself; it takes no --port");
    }
    return runStop(config, output);
  }
  noteOlderData(config, output);
  return command === "ui"
    ? runUi(config, values.open ?? false, env, output)
    : runServer(config, env, output);
};

/** Runs one command line. Resolves with the exit code; anything it can't do is a thrown error. */
export const main = async (argv: string[], env: Env, output: Output): Promise<number> => {
  const [command, ...args] = argv;
  if (command === "skill") {
    return runSkillCommand(args, {
      cliVersion: version,
      dataDir: standardDataDir(process.platform, env, homedir()),
      home: homedir(),
      env,
      stdinIsTTY: process.stdin.isTTY,
      stdoutIsTTY: process.stdout.isTTY,
      io: output,
    });
  }
  if (command === "update") {
    return runUpdateCommand(args, { env, installedVersion: version, io: output });
  }
  if (command === "help") await runHelp(args[0], output);
  else if (!command || command.startsWith("-") || command === "ui" || command === "stop") {
    await runOwnCommand(argv, env, output);
  } else output.out(await runOperation(command, args, env, output));
  await offerSkillInstall(argv, env, output);
  return 0;
};
