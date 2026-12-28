import { readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import {
  AGENT_HEADER,
  type Failure,
  HOST,
  KEY_HEADER,
  PRESENCE_PATH,
  type ServerInfo,
  STOP_LIMIT_MS,
  STOP_PATH,
  type StopReply,
} from "../protocol";
import { build, type Config, Problem, readServer } from "../shared/runtime";

// Finds the background server, starts it, replaces it or stops it. Everything a command does goes
// through `call`.

/** Set for the server a command starts: the file where it says why it can't start. */
export const BACKGROUND_ENV = "TAILORY_BACKGROUND";

const windows = process.platform === "win32";

/** Windows looks for a bare program name in the current folder first, so name system tools fully. */
export const system32 = (...parts: string[]) =>
  path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", ...parts);

// A command run from PowerShell gets a copy of the caller's output pipe, and Node passes it on to
// its children. A server holding it keeps the caller waiting after the command ends. Start-Process
// without redirection passes nothing on. The cmdlets carry their module's name because PowerShell
// otherwise searches every module, which can take over ten seconds. The launcher stays to report a
// server that fails to start; `call` ends it once it has its answer.
const WINDOWS_START = [
  "$server = Microsoft.PowerShell.Management\\Start-Process -PassThru -WindowStyle Hidden -FilePath $env:TAILORY_NODE -ArgumentList $env:TAILORY_ARGUMENTS",
  "$null = $server.Handle", // Without this, ExitCode stays empty.
  "Microsoft.PowerShell.Management\\Wait-Process -InputObject $server -Timeout 30",
  "exit $server.ExitCode",
].join("; ");

/** Starts a background server from this file, which is the whole `tailory` command. */
const launch = (port: number) => {
  // One file for each start, so it can't show another start's reason. It isn't in the data folder,
  // which may be what the server can't write to.
  const reasonFile = path.join(tmpdir(), `tailory-${crypto.randomUUID()}.json`);
  const { spawn } = process.getBuiltinModule("node:child_process");
  const args = [fileURLToPath(import.meta.url), "server", "run", "--port", String(port)];
  const env = { ...process.env, [BACKGROUND_ENV]: reasonFile };
  // The server outlives this command, so it mustn't keep the caller's folder in use.
  const options = {
    cwd: path.parse(process.execPath).root,
    stdio: "ignore",
    windowsHide: true,
  } as const;
  const child = windows
    ? spawn(
        system32("WindowsPowerShell", "v1.0", "powershell.exe"),
        ["-NoProfile", "-NonInteractive", "-Command", WINDOWS_START],
        {
          ...options,
          env: {
            ...env,
            TAILORY_NODE: process.execPath,
            TAILORY_ARGUMENTS: args.map((arg) => `"${arg}"`).join(" "),
          },
        }
      )
    : spawn(process.execPath, args, { ...options, env, detached: true });
  child.once("error", () => {});
  child.unref();
  /** Why the server ended without starting. */
  const whyItFailed = () => {
    try {
      const failure: Failure = JSON.parse(readFileSync(reasonFile, "utf8"));
      rmSync(reasonFile);
      return new Problem(failure.reason, failure.message, failure.action);
    } catch {
      return new Problem(
        "failed",
        "Tailory couldn't start.",
        "Run `tailory server run` to see why."
      );
    }
  };
  return { child, whyItFailed };
};

/** The server took the request on, then went away without answering it. */
class Interrupted extends Problem {}

const BLOCKED = ["EACCES", "EPERM", "ERR_ACCESS_DENIED", "EADDRNOTAVAIL", "ENETUNREACH"];

type Answer = { body: string };

/**
 * Sends one request. "absent" and "busy" mean the server never took it on, so it has not run and
 * can be sent again. After the server's go-ahead it is never sent again: a server that goes away
 * then may or may not have saved, and only the person or agent can check.
 */
const send = (
  server: ServerInfo,
  target: string,
  input = "",
  agent = ""
): Promise<Answer | "absent" | "busy"> => {
  // Importing node:http instead makes every command about 20 ms slower.
  const { request } = process.getBuiltinModule("node:http");
  return new Promise((resolve, reject) => {
    let taken = false;
    const interrupted = () =>
      reject(
        new Interrupted("unconfirmed", "Tailory stopped before it answered.", "Run it again.")
      );
    const outgoing = request(`${server.url}${target}`, {
      method: "POST",
      agent: false,
      headers: {
        [KEY_HEADER]: server.key,
        [AGENT_HEADER]: agent,
        "content-type": "application/json",
        "content-length": Buffer.byteLength(input),
        expect: "100-continue",
      },
    });
    outgoing.flushHeaders();
    outgoing.setTimeout(5_000, () => {
      resolve("busy");
      outgoing.destroy();
    });
    outgoing.once("continue", () => {
      taken = true;
      // Printing a long resume can take a while. Only stopping has a limit.
      outgoing.setTimeout(target === STOP_PATH ? STOP_LIMIT_MS + 5_000 : 0);
      outgoing.end(input);
    });
    outgoing.once("response", (response) => {
      const { statusCode } = response;
      if (!taken) {
        outgoing.destroy();
        return resolve(statusCode === 503 ? "busy" : "absent");
      }
      let body = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => {
        body += chunk;
      });
      response.once("error", interrupted);
      response.once("end", () => resolve({ body }));
    });
    outgoing.on("error", ({ code = "" }: NodeJS.ErrnoException) => {
      if (taken) return interrupted();
      if (!BLOCKED.includes(code)) return resolve("absent");
      reject(
        new Problem(
          "blocked",
          `Tailory isn't allowed to connect to ${HOST} (${code}).`,
          `Allow it to listen and connect on ${HOST}, this computer's own address, then try again.`
        )
      );
    });
  });
};

const askToStop = async (server: ServerInfo) => {
  try {
    return await send(server, STOP_PATH);
  } catch (error) {
    if (error instanceof Interrupted) return "absent";
    throw error;
  }
};

/**
 * Sends a request to this build's server, starting it first when there is none. A server from
 * another build is asked to stop, which it does after finishing its work. This build's then takes
 * its port, unless another was asked for, so that the tabs open on it go on working.
 */
export const call = async (config: Config, target: string, input?: string, agent?: string) => {
  const deadline = Date.now() + 30_000;
  let started: ReturnType<typeof launch> | undefined;
  let server: ServerInfo | null = null;
  let { port } = config;
  try {
    while (Date.now() < deadline) {
      server = readServer(config.dataDir);
      const ours = server?.build === build;
      if (server && !ours && !config.portAsked) port = Number(new URL(server.url).port);
      const answer = !server
        ? "absent"
        : ours
          ? await send(server, target, input, agent)
          : await askToStop(server);
      if (server && ours && typeof answer === "object") return { url: server.url, ...answer };
      if (answer === "absent") {
        // A server that exits with 0 found another one, so look again.
        const child = started?.child;
        if (!child || child.exitCode === 0) started = launch(port);
        else if (child.exitCode !== null || child.signalCode) throw started?.whyItFailed();
      }
      await delay(20);
    }
  } finally {
    // Only the launcher: the server isn't its child.
    if (windows) started?.child.kill();
  }
  throw new Problem(
    "busy",
    server
      ? `Tailory (process ${server.pid}) is still busy. It didn't take this on.`
      : "Tailory didn't start in time.",
    "Try again in a moment. If that doesn't help, run `tailory server stop` first."
  );
};

/** Whether the server in server.json answers. It is still running while it stops. */
export const answers = async (server: ServerInfo) =>
  (await send(server, PRESENCE_PATH)) !== "absent";

/** Stops the server, whichever build it is. Null when none is running. */
export const stopServer = async ({ dataDir }: Config): Promise<StopReply | null> => {
  const server = readServer(dataDir);
  if (!server) return null;
  const answer = await askToStop(server);
  const deadline = Date.now() + STOP_LIMIT_MS + 5_000;
  while (readServer(dataDir)?.pid === server.pid) {
    if (answer === "absent") return null;
    if (Date.now() > deadline) {
      throw new Problem(
        "busy",
        `Tailory (process ${server.pid}) didn't stop.`,
        "Run `tailory server stop` again in a moment."
      );
    }
    await delay(25);
  }
  return { unfinished: 0, ...(typeof answer === "object" ? JSON.parse(answer.body) : {}) };
};
