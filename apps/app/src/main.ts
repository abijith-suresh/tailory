import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { fileURLToPath } from "node:url";

import {
  AGENT_KEY_HEADER,
  announceServer,
  newAgentKey,
  runAgentCommand,
  runHelp,
  runningServer,
  sentAgentKey,
} from "./server/agent-cli";
import {
  type Config,
  ConfigError,
  HOST,
  parseCommand,
  SERVER_COMMANDS,
  USAGE,
} from "./server/config";
import { localCommand } from "./server/connect";
import { type Database, openDatabase } from "./server/db";
import {
  IDLE_EXIT_MS,
  type Requests,
  refuseWhileStopping,
  trackRequests,
  watchIdle,
} from "./server/lifecycle";
import { LockError } from "./server/lock";
import { localRequestRejection, rejectionText } from "./server/loopback";
import { setAgentKey, setRuntime } from "./server/runtime";
import { BACKGROUND_ENV, launchBackground, runStop, runUi, STOP_PATH } from "./server/ui";

declare const __TAILORY_VERSION__: string;

type NodeListener = (req: IncomingMessage, res: ServerResponse) => Promise<void>;
type NodeEntry = { createListener: () => NodeListener };

const say = (line: string) => process.stdout.write(`${line}\n`);
const fail = (line: string) => process.stderr.write(`${line}\n`);
const terminal = { out: say, err: fail };

/** The bin this build runs from (dist/server/main.js is two folders below the package). */
const binPath = () => fileURLToPath(new URL("../../bin/tailory.mjs", import.meta.url));

/**
 * `tailory stop` asks a background Tailory to stop with a POST to STOP_PATH carrying the key
 * from server.json. It says how many other requests are still under way; those finish first.
 * A Tailory started in a terminal refuses: Ctrl+C there stops it.
 */
const answerStop = (
  req: IncomingMessage,
  res: ServerResponse,
  requests: Requests,
  stop: (() => void) | undefined
) => {
  const send = (status: number, body: object) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(`${JSON.stringify(body)}\n`);
  };
  if (req.method !== "POST") return send(405, { error: "Method not allowed" });
  if (!sentAgentKey(req.headers[AGENT_KEY_HEADER] as string | undefined)) {
    return send(403, { error: "Wrong or missing key" });
  }
  if (!stop) {
    return send(409, { error: "This Tailory runs in a terminal. Press Ctrl+C there to stop it." });
  }
  res.once("finish", stop);
  // Not counting this request.
  send(202, { waiting: requests.active() - 1 });
};

const listen = (config: Config, listener: NodeListener, stop: () => (() => void) | undefined) =>
  new Promise<{ server: ReturnType<typeof createServer>; requests: Requests }>(
    (resolve, reject) => {
      const server = createServer((req, res) => {
        // The plugin's listener serves static files before middleware runs, so the loopback check
        // happens here too, ahead of everything.
        const reason = localRequestRejection({
          host: req.headers.host,
          origin: req.headers.origin,
        });
        if (reason) {
          res.writeHead(403, { "content-type": "text/plain; charset=utf-8" });
          res.end(`${rejectionText(reason)}\n`);
          return;
        }
        if (requests.stopping()) return refuseWhileStopping(res);
        if (req.url === STOP_PATH) return answerStop(req, res, requests, stop());
        void listener(req, res);
      });
      const requests = trackRequests(server);
      server.once("error", reject);
      server.listen(config.port, HOST, () => {
        server.off("error", reject);
        resolve({ server, requests });
      });
    }
  );

const describeStartupError = (error: unknown, config: Config): string => {
  const { code } = error as NodeJS.ErrnoException;
  if (code === "EADDRINUSE") {
    return `Port ${config.port} is already in use. Pick another with --port.`;
  }
  if (code === "EACCES" || code === "EPERM") {
    return `Not allowed to listen on ${HOST}:${config.port}. Pick another port with --port.`;
  }
  if (error instanceof LockError) return error.message;
  return `Tailory could not start: ${(error as Error).stack ?? String(error)}`;
};

/** Runs the `tailory` command. Resolves with the exit code when it exits early. */
export const main = async (argv: string[], env = process.env): Promise<number | undefined> => {
  // `tailory help` and `tailory <command>`: the command line agents use on this computer.
  const [first] = argv;
  if (first && !first.startsWith("-") && !SERVER_COMMANDS.includes(first)) {
    const io = {
      out: (text: string) => process.stdout.write(text.endsWith("\n") ? text : `${text}\n`),
      err: fail,
      stdin: async () => readFileSync(0, "utf8"),
    };
    return first === "help" ? runHelp(argv.slice(1), io, USAGE) : runAgentCommand(argv, env, io);
  }

  let config: Config;
  try {
    const command = parseCommand(argv, env);
    if (command.kind === "help") {
      say(USAGE);
      return 0;
    }
    if (command.kind === "version") {
      say(__TAILORY_VERSION__);
      return 0;
    }
    if (command.kind === "ui") {
      const { config } = command;
      return runUi(config, command.open, terminal, {
        launch: () => launchBackground(binPath(), config, env),
        command: localCommand(env, __TAILORY_VERSION__),
      });
    }
    if (command.kind === "stop") return runStop(command.config, terminal);
    config = command.config;
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    fail(error.message);
    fail("Run tailory --help for the options.");
    return 2;
  }

  // Started by `tailory ui`: no terminal to stop it from, so it stops on `tailory stop` or once
  // nothing uses it.
  const background = env[BACKGROUND_ENV] === "1";
  const started = performance.now();
  let database: Database | undefined;
  try {
    const running = runningServer(config.dataDir);
    if (running?.background) {
      fail(
        `Tailory is already running in the background at ${running.url}. Open that address, or stop it with ${localCommand(env, __TAILORY_VERSION__)} stop first.`
      );
      return 1;
    }
    database = await openDatabase(config.dataDir);
    setRuntime(config, database);
    const nodeEntry = new URL("./node.js", import.meta.url).href;
    const { createListener } = (await import(/* @vite-ignore */ nodeEntry)) as NodeEntry;
    let stop: (() => void) | undefined;
    const { server, requests: tracked } = await listen(config, createListener(), () =>
      background ? stop : undefined
    );
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : config.port;
    const url = `http://${HOST}:${port}`;
    const key = newAgentKey();
    setAgentKey(key);
    const forget = announceServer(config.dataDir, url, key, background);

    say(`Tailory ${__TAILORY_VERSION__} is running at ${url}`);
    say(`Data: ${config.dataDir}`);
    say(
      `Ready in ${Math.round(performance.now() - started)} ms.${background ? "" : " Press Ctrl+C to stop."}`
    );

    const open = database;
    // Finishes the requests under way, a save or an export, before closing the database. New
    // ones get 503 meanwhile. In a terminal, a second Ctrl+C ends Tailory at once.
    stop = () => {
      if (tracked.stopping()) return;
      if (!background && tracked.active() > 0) {
        say("Stopping once the work under way is done. Press Ctrl+C again to stop now.");
      }
      void tracked
        .stop(async () => {
          forget();
          server.close();
          server.closeAllConnections();
          await open.close();
        })
        .finally(() => process.exit(0));
    };
    if (background) {
      // TAILORY_IDLE_MS shortens the wait for the packed-app tests.
      const idleMs = Number(env.TAILORY_IDLE_MS) || IDLE_EXIT_MS;
      watchIdle(tracked, idleMs, () => {
        say("Stopping: nothing has used Tailory for a while.");
        stop?.();
      });
    }
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
    return undefined;
  } catch (error) {
    await database?.close().catch(() => {});
    fail(describeStartupError(error, config));
    return 1;
  }
};
