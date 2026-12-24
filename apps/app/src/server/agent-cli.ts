import { randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { hostname } from "node:os";
import path from "node:path";
import { z } from "zod";

import { type Config, ConfigError, HOST, resolveConfig } from "./config";
import {
  DatabaseError,
  type Db,
  explainDataError,
  isDatabaseOpen,
  olderDataNotice,
  openDatabase,
} from "./db";
import { getAgentKey, getConfig, setRuntime } from "./runtime";
import { registerResumeTools, type ToolContext, ToolError, type ToolSpec } from "./tools";

// Agents use Tailory through its command line: `tailory get-profile`,
// `tailory tailor-application --input '{...}'`. Each command is one of the resume tools.
//
// While `tailory` is running, a command goes to it over loopback, with the key the server wrote
// to server.json in the data folder (readable by this user only). When Tailory isn't running, the
// command opens the data folder itself, runs, and closes it.

/** Where a running local server tells commands how to reach it. */
export const serverFile = (dataDir: string) => path.join(dataDir, "server.json");

/** Commands are POSTed here, one path per tool. */
export const AGENT_PATH = "/cli/";
export const AGENT_KEY_HEADER = "x-tailory-key";
export const AGENT_NAME_HEADER = "x-tailory-agent";
/** A Tailory answers a check-in carrying its key with its pid, so `tailory ui` knows it's the one. */
export const SERVER_PID_HEADER = "x-tailory-pid";

export type ServerInfo = {
  pid: number;
  hostname: string;
  url: string;
  key: string;
  /** Started by `tailory ui`, so `tailory stop` may stop it. */
  background?: boolean;
};

type Tool = { spec: ToolSpec; handler: (input: unknown) => Promise<string> };

const tools = (context: ToolContext): Map<string, Tool> => {
  const found = new Map<string, Tool>();
  registerResumeTools((name, spec, handler) => found.set(name, { spec, handler }), context);
  return found;
};

/** The tools, in order, for help and for telling a command from a typo. */
const toolSpecs = () => tools({ origin: "", agent: "" });

/** get_profile is typed as get-profile on the command line; either spelling works. */
const toolName = (command: string) => command.replaceAll("-", "_");
const commandName = (tool: string) => tool.replaceAll("_", "-");

/** Runs one tool as the agent. Throws ToolError for anything the agent or the person can fix. */
export const runTool = async (name: string, input: unknown, context: ToolContext) => {
  const tool = tools(context).get(name);
  if (!tool) throw new ToolError(`There is no command ${commandName(name)}. Run tailory help.`);
  const parsed = tool.spec.inputSchema.safeParse(input ?? {});
  if (!parsed.success) {
    throw new ToolError(
      `The input for ${commandName(name)} doesn't fit:\n${z.prettifyError(parsed.error)}\nRun tailory help ${commandName(name)} for its input.`
    );
  }
  try {
    return await tool.handler(parsed.data);
  } catch (error) {
    // Such as a full disk.
    const problem = explainDataError(error, getConfig().dataDir);
    throw problem ? new ToolError(problem.message) : error;
  }
};

// --- The server side: commands sent to a running Tailory ---------------------------------------

const keyMatches = (sent: string | null | undefined, key: string) => {
  if (!sent) return false;
  const a = Buffer.from(sent);
  const b = Buffer.from(key);
  return a.length === b.length && timingSafeEqual(a, b);
};

/** True when a request carries this server's key from server.json. */
export const sentAgentKey = (sent: string | null | undefined) => {
  const key = getAgentKey();
  return key !== undefined && keyMatches(sent, key);
};

/**
 * Answers a command sent to the running server: `POST /cli/<tool>` with the input as JSON. Only
 * with the key from server.json, so another account on this computer, or a web page, can't use
 * it. The loopback Host and Origin check has already run.
 */
export const handleAgentCommand = async (request: Request) => {
  const key = getAgentKey();
  if (!key) return new Response("Not found", { status: 404 });
  if (request.method !== "POST") return new Response(null, { status: 405 });
  if (!keyMatches(request.headers.get(AGENT_KEY_HEADER), key)) {
    return Response.json({ error: "Wrong or missing key" }, { status: 403 });
  }
  let input: unknown;
  try {
    input = await request.json();
  } catch {
    return Response.json({ error: "The input isn't JSON." }, { status: 400 });
  }
  const url = new URL(request.url);
  try {
    const text = await runTool(url.pathname.slice(AGENT_PATH.length), input, {
      origin: url.origin,
      agent: request.headers.get(AGENT_NAME_HEADER)?.trim() || "Tailory CLI",
    });
    return Response.json({ text });
  } catch (error) {
    if (error instanceof ToolError) return Response.json({ error: error.message }, { status: 400 });
    throw error;
  }
};

/** A new key for a server about to start. */
export const newAgentKey = () => randomBytes(24).toString("base64url");

/** Tells commands where the running server is. Returns the function that takes it back. */
export const announceServer = (dataDir: string, url: string, key: string, background = false) => {
  const file = serverFile(dataDir);
  const info: ServerInfo = { pid: process.pid, hostname: hostname(), url, key, background };
  writeFileSync(file, `${JSON.stringify(info)}\n`, { mode: 0o600 });
  const remove = () => {
    try {
      // Only if it is still ours: another Tailory may have started since.
      if (readServer(dataDir)?.pid === process.pid) unlinkSync(file);
    } catch {}
  };
  process.once("exit", remove);
  return remove;
};

/** The only address a Tailory announces: loopback, a port, nothing else. */
const SERVER_URL = /^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})$/;
/** newAgentKey's alphabet, so the key is safe to send as a header. */
const SERVER_KEY = /^[A-Za-z0-9_-]{16,128}$/;

/** What server.json says, or null unless every field has the shape Tailory writes. */
export const readServer = (dataDir: string): ServerInfo | null => {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(serverFile(dataDir), "utf8"));
  } catch {
    return null;
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const info = raw as Partial<Record<keyof ServerInfo, unknown>>;
  const port = typeof info.url === "string" ? Number(info.url.match(SERVER_URL)?.[1]) : Number.NaN;
  const valid =
    typeof info.pid === "number" &&
    Number.isSafeInteger(info.pid) &&
    info.pid > 0 &&
    typeof info.hostname === "string" &&
    port <= 65535 &&
    typeof info.key === "string" &&
    SERVER_KEY.test(info.key) &&
    (info.background === undefined || typeof info.background === "boolean");
  return valid ? (info as ServerInfo) : null;
};

const isRunning = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
};

/**
 * The running server on this computer, or null when there is none: server.json is well formed, the
 * process it names is running here, and the data folder's database is open.
 */
export const runningServer = (dataDir: string) => {
  const info = readServer(dataDir);
  if (!info || info.hostname !== hostname() || !isRunning(info.pid)) return null;
  return isDatabaseOpen(dataDir) ? info : null;
};

// --- The command line --------------------------------------------------------------------------

type Env = Record<string, string | undefined>;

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

export type Io = {
  out: (text: string) => void;
  err: (text: string) => void;
  stdin: () => Promise<string>;
};

const firstSentence = (text: string) => text.match(/^.*?\.(\s|$)/)?.[0].trim() ?? text;

export const agentHelp = () => {
  const lines = [...toolSpecs()].map(
    ([name, { spec }]) => `  ${commandName(name).padEnd(20)} ${firstSentence(spec.description)}`
  );
  return `Commands for agents, run against the Tailory on this computer:

${lines.join("\n")}

  tailory <command> [--input <json> | --input @<file> | --input -]

Input is a JSON object: inline, from a file (@path), or from stdin (-). Each command prints a line
saying what happened, then its result as JSON. Run tailory help <command> for its input.

How to work with Tailory:
  1. Run get-profile. If it is empty, ask the person to import a resume in the app, or to
     approve filling in the profile with update-profile.
  2. Run list-applications with the company as query and archived set to "include".
     Match the role and posting link. Ask if the match is unclear or archived.
     Use get-application for a match and create-application only for a new job.
  3. Use tailor-application to select and reword entries for the job. Set the requested
     page target and check the reported fit.
  4. Reword only what the profile supports. Never add experience the person doesn't have.
  5. Tell the person what changed and whether it fits. Give them the application's link
     so they can keep or undo each edit on the page.
  6. Record progress with update-application when asked. Run export-resume while Tailory
     is running; start it with tailory ui if it isn't. Download links expire after an hour
     or when Tailory stops.

Tailoring an application never changes the profile. Change the profile only when the person asks.
`;
};

const commandHelp = (name: string, spec: ToolSpec) =>
  `tailory ${commandName(name)}${Object.keys(spec.inputSchema.shape).length ? " --input <json>" : ""}

${spec.description}

Input (JSON Schema):
${JSON.stringify(z.toJSONSchema(spec.inputSchema, { unrepresentable: "any" }), null, 2)}
`;

/** `tailory help [command]`. */
export const runHelp = (argv: string[], io: Io, usage: string): number => {
  const [topic] = argv;
  if (!topic) {
    io.out(`${usage}\n${agentHelp()}`);
    return 0;
  }
  const tool = toolSpecs().get(toolName(topic));
  if (!tool) {
    io.err(`There is no command ${topic}. Run tailory help for the list.`);
    return 2;
  }
  io.out(commandHelp(toolName(topic), tool.spec));
  return 0;
};

const readInput = async (value: string | undefined, io: Io): Promise<unknown> => {
  if (value === undefined) return {};
  const text =
    value === "-"
      ? await io.stdin()
      : value.startsWith("@")
        ? await readFile(value.slice(1), "utf8")
        : value;
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new ToolError(`The input isn't valid JSON: ${(error as Error).message}`);
  }
};

const parseArgs = (argv: string[]) => {
  const [command, ...rest] = argv;
  let input: string | undefined;
  for (let index = 0; index < rest.length; index++) {
    const arg = rest[index] as string;
    if (arg === "--input" || arg === "-i") {
      input = rest[++index];
      if (input === undefined) throw new ToolError(`${arg} needs a value.`);
    } else if (arg.startsWith("--input=")) {
      input = arg.slice("--input=".length);
    } else {
      throw new ToolError(`Unknown option ${arg}. Run tailory help ${command}.`);
    }
  }
  return { command: command as string, input };
};

const sendToServer = async (server: ServerInfo, name: string, input: unknown, agent: string) => {
  let response: Response;
  try {
    response = await fetch(new URL(`${AGENT_PATH}${name}`, server.url), {
      method: "POST",
      // The key goes to the address in server.json and nowhere else.
      redirect: "error",
      headers: {
        "content-type": "application/json",
        [AGENT_KEY_HEADER]: server.key,
        [AGENT_NAME_HEADER]: agent,
      },
      body: JSON.stringify(input),
    });
  } catch (error) {
    throw new ToolError(
      `Tailory (process ${server.pid}) didn't answer at ${server.url}: ${(error as Error).message}`
    );
  }
  const body = (await response.json().catch(() => null)) as {
    text?: string;
    error?: string;
  } | null;
  if (response.ok && typeof body?.text === "string") return body.text;
  throw new ToolError(body?.error ?? `Tailory answered ${response.status}.`);
};

const runHere = async (config: Config, name: string, input: unknown, agent: string, io: Io) => {
  // A download link is signed with a key the running app makes at start-up, so a link made here
  // would never open.
  if (name === "export_resume") {
    throw new ToolError(
      "Tailory isn't running, and download links come from it. Start it with tailory ui, then run this again."
    );
  }
  const notice = olderDataNotice(config.dataDir);
  let db: Db;
  try {
    db = openDatabase(config.dataDir);
  } catch (error) {
    if (error instanceof DatabaseError) throw new ToolError(error.message);
    throw error;
  }
  if (notice) io.err(notice);
  try {
    setRuntime(config, db);
    // The address the web app will be at once it starts, for the links in the answer.
    return await runTool(name, input, { origin: `http://${HOST}:${config.port}`, agent });
  } finally {
    db.close();
  }
};

/** Runs `tailory <command>`. Resolves with the exit code. */
export const runAgentCommand = async (argv: string[], env: Env, io: Io): Promise<number> => {
  let config: Config;
  let parsed: ReturnType<typeof parseArgs>;
  try {
    config = resolveConfig(env);
    parsed = parseArgs(argv);
  } catch (error) {
    if (!(error instanceof ToolError || error instanceof ConfigError)) throw error;
    io.err(error.message);
    return 2;
  }
  const name = toolName(parsed.command);
  if (!toolSpecs().has(name)) {
    io.err(`There is no command ${parsed.command}. Run tailory help for the list.`);
    return 2;
  }
  try {
    const input = await readInput(parsed.input, io);
    const agent = agentName(env);
    const server = runningServer(config.dataDir);
    io.out(
      server
        ? await sendToServer(server, name, input, agent)
        : await runHere(config, name, input, agent, io)
    );
    return 0;
  } catch (error) {
    if (!(error instanceof ToolError)) throw error;
    io.err(error.message);
    return 1;
  }
};
