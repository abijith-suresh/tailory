import { writeFileSync } from "node:fs";
import path from "node:path";

import guide from "../../skills/tailory/SKILL.md?raw";
import {
  AGENT_PATH,
  type ExportedFile,
  type Failure,
  PRESENCE_PATH,
  type Reply,
} from "../protocol";
import { localCommand } from "../shared/agent-prompt";
import {
  COMMAND_NAMES,
  type CommandName,
  isServerCommand,
  type LocalCommand,
  type ServerCommand,
  whenUnsure,
} from "../shared/commands";
import {
  build,
  type Config,
  type Env,
  olderDataNotice,
  Problem,
  readServer,
  resolveConfig,
  version,
} from "../shared/runtime";
import { readArguments, type Stdin, type Values } from "./arguments";
import { answers, BACKGROUND_ENV, call, stopServer, system32 } from "./connect";
import { helpAll, helpFor } from "./help";

// What each `tailory` command does. The ones for the profile and the applications are sent to the
// server; the rest run here.

export type Io = {
  out: (text: string) => void;
  err: (text: string) => void;
  stdin: () => Stdin;
};

/** The part of dist/server/main.js that runs the server. */
type ServerModule = {
  serve: (
    config: Config,
    options: { background: boolean; idleMs?: number }
  ) => Promise<string | null>;
};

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

const noteOlderData = ({ dataDir }: Config, { err }: Io) => {
  const notice = olderDataNotice(dataDir);
  if (notice) err(notice);
};

/** Has the server run a command. Its input is sent once: see protocol.ts. */
const runOnServer = async <T>(
  name: ServerCommand,
  values: Values,
  config: Config,
  env: Env
): Promise<T> => {
  const target = `${AGENT_PATH}${name.replace(" ", "/")}`;
  try {
    const answer = await call(config, target, JSON.stringify(values), agentName(env));
    const reply: Reply<T> = JSON.parse(answer.body);
    if (reply.ok) return reply.data;
    const { reason, message, action } = reply.error;
    throw new Problem(reason, message, action);
  } catch (error) {
    if (error instanceof Problem && error.reason !== "unconfirmed") throw error;
    const { message } = error as Error;
    throw new Problem("unconfirmed", message, whenUnsure(name, values.id as string));
  }
};

/** Writes the resume to a file. Never over another one, unless told to. */
const runExport = async (
  name: "profile export" | "application export",
  { output, force, ...values }: Values,
  config: Config,
  env: Env
) => {
  const wanted = output as string | undefined;
  const format = values.format ?? (wanted?.toLowerCase().endsWith(".json") ? "json" : "pdf");
  const file = await runOnServer<ExportedFile>(name, { ...values, format }, config, env);
  const target = path.resolve(wanted ?? file.name);
  try {
    writeFileSync(target, Buffer.from(file.base64, "base64"), { flag: force ? "w" : "wx" });
  } catch (error) {
    const { code, message } = error as NodeJS.ErrnoException;
    if (code === "EEXIST") {
      throw new Problem(
        "exists",
        `${target} is already there. It was left as it is.`,
        "Give another name with --output, or replace the file with --force."
      );
    }
    throw new Problem("file", `Can't write ${target}: ${message}`, "Choose a place with --output.");
  }
  return { path: target, format };
};

/** Runs a program that opens the browser. Some become the browser, so still running is success. */
const opens = (command: string, args: string[]): Promise<boolean> =>
  new Promise((resolve) => {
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

const openInBrowser = async (url: string): Promise<boolean> => {
  const windowsOpener = ["url.dll,FileProtocolHandler", url];
  if (process.platform === "win32") return opens(system32("rundll32.exe"), windowsOpener);
  if (process.platform === "darwin") return opens("open", [url]);
  return (
    (await opens("xdg-open", [url])) ||
    // In WSL, the browser is the one in Windows.
    (await opens("/mnt/c/Windows/System32/rundll32.exe", windowsOpener))
  );
};

const runUi = async ({ print }: Values, config: Config) => {
  const { url } = await call(config, PRESENCE_PATH);
  if (!print && !(await openInBrowser(url))) {
    throw new Problem(
      "no-browser",
      `Tailory is running at ${url}, but no browser could be opened.`,
      `Open ${url} in a browser on this computer.`
    );
  }
  return { url };
};

const runStatus = async ({ dataDir }: Config) => {
  const server = readServer(dataDir);
  if (!server || !(await answers(server))) return { running: false, dataDir };
  return { running: true, url: server.url, version: server.version, dataDir };
};

const runStop = async (config: Config) => {
  const stopped = await stopServer(config);
  return { stopped: stopped !== null, cutOff: stopped?.unfinished || undefined };
};

/** The server, in this process. In the background it is the same without a terminal. */
const runServer = async (config: Config, env: Env) => {
  const reasonFile = env[BACKGROUND_ENV];
  try {
    const running = readServer(config.dataDir);
    if (running && running.build !== build) await stopServer(config);
    // Solid picks its code by this as it loads.
    process.env.NODE_ENV ??= "production";
    const main = new URL("./server/main.js", import.meta.url).href;
    const { serve }: ServerModule = await import(/* @vite-ignore */ main);
    // TAILORY_IDLE_MS shortens the wait for the packed-app tests.
    const idleMs = Number(env.TAILORY_IDLE_MS) || undefined;
    const url = await serve(config, { background: reasonFile !== undefined, idleMs });
    if (url) return { url, dataDir: config.dataDir };
  } catch (error) {
    // The command that started this process reads the reason there.
    if (reasonFile) writeFileSync(reasonFile, JSON.stringify(failureOf(error)), { mode: 0o600 });
    throw error;
  }
  const url = readServer(config.dataDir)?.url;
  // The command that started this process finds the other one, so for it this is no failure.
  if (reasonFile) return { url };
  throw new Problem(
    "already-running",
    `Tailory is already running${url ? ` at ${url}` : ""}.`,
    "Run `tailory ui` to open it, or `tailory server stop` first."
  );
};

const failureOf = (error: unknown): Failure => {
  // By name: the server's bundle has its own copy of the class.
  if ((error as Error).name === "Problem") {
    const { reason, message, action } = error as Problem;
    return { reason, message, action };
  }
  return {
    reason: "failed",
    message: `Tailory failed: ${(error as Error).message}`,
    action: "Run `tailory server status` to see whether Tailory runs, then try again.",
  };
};

/** The command `argv` starts with. */
const commandOf = ([first = "", second = ""]: string[]): CommandName => {
  const name = COMMAND_NAMES.find((known) => known === first || known === `${first} ${second}`);
  if (name) return name;
  const group = COMMAND_NAMES.filter((known) => known.startsWith(`${first} `));
  if (group.length === 0) {
    throw new Problem(
      "usage",
      `There is no command "${first}".`,
      "Run `tailory help` for the list."
    );
  }
  throw new Problem(
    "usage",
    second && !second.startsWith("-")
      ? `There is no command "${first} ${second}".`
      : `"${first}" needs one more word.`,
    `Use one of: ${group.map((known) => `\`tailory ${known}\``).join(", ")}.`
  );
};

/** Runs one command line. Its answer is text to print as it is, or the data of a JSON answer. */
const run = async (argv: string[], env: Env, io: Io): Promise<string | object> => {
  const [first = "--help"] = argv;
  if (first === "--version" || first === "-v") return version;
  const command = localCommand(env, version);
  const page = (text: string) =>
    command === "tailory" ? text : `Where this says \`tailory\`, run \`${command}\`.\n\n${text}`;
  if (first === "--help" || first === "-h") return page(helpAll());
  const name = commandOf(argv);
  const args = argv.slice(name.split(" ").length);
  if (args.includes("--help") || args.includes("-h")) return page(helpFor(name));
  if (name === "help") return page(args.length ? helpFor(commandOf(args)) : helpAll());

  const values = await readArguments(name, args, io.stdin);
  if (name === "guide") return page(guide.replace(/^---.*?\n---\s+/s, ""));
  const { port, ...rest } = values as Values & { port?: string };
  const config = resolveConfig(env, { port });
  if (name !== "server status" && name !== "server stop") noteOlderData(config, io);
  if (name === "profile export" || name === "application export") {
    return runExport(name, rest, config, env);
  }
  if (isServerCommand(name)) return runOnServer(name, rest, config, env);
  const local: Record<LocalCommand, () => Promise<object>> = {
    ui: () => runUi(rest, config),
    "server status": () => runStatus(config),
    "server stop": () => runStop(config),
    "server run": () => runServer(config, env),
  };
  return local[name]();
};

/** Runs one command line, prints its answer and returns the exit code. */
export const main = async (argv: string[], env: Env, io: Io): Promise<number> => {
  try {
    const answer = await run(argv, env, io);
    io.out(typeof answer === "string" ? answer : JSON.stringify({ ok: true, data: answer }));
    return 0;
  } catch (error) {
    const { action, ...failure } = failureOf(error);
    // An action's commands run as written, also when npx started this.
    const runnable = action.replaceAll("`tailory ", `\`${localCommand(env, version)} `);
    io.out(JSON.stringify({ ok: false, error: { ...failure, action: runnable } }));
    return 1;
  }
};
