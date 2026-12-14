import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";

import { announceServer, newAgentKey, runAgentCommand, runHelp } from "./server/agent-cli";
import { type Config, ConfigError, HOST, parseCommand, USAGE } from "./server/config";
import { type Database, openDatabase } from "./server/db";
import { LockError } from "./server/lock";
import { localRequestRejection, rejectionText } from "./server/loopback";
import { setAgentKey, setRuntime } from "./server/runtime";

declare const __TAILORY_VERSION__: string;

type NodeListener = (req: IncomingMessage, res: ServerResponse) => Promise<void>;
type NodeEntry = { createListener: () => NodeListener };

const say = (line: string) => process.stdout.write(`${line}\n`);
const fail = (line: string) => process.stderr.write(`${line}\n`);

const listen = (config: Config, listener: NodeListener) =>
  new Promise<ReturnType<typeof createServer>>((resolve, reject) => {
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
      void listener(req, res);
    });
    server.once("error", reject);
    server.listen(config.port, HOST, () => {
      server.off("error", reject);
      resolve(server);
    });
  });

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
  if (first && !first.startsWith("-")) {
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
    config = command.config;
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    fail(error.message);
    fail("Run tailory --help for the options.");
    return 2;
  }

  const started = performance.now();
  let database: Database | undefined;
  try {
    database = await openDatabase(config.dataDir);
    setRuntime(config, database);
    const nodeEntry = new URL("./node.js", import.meta.url).href;
    const { createListener } = (await import(/* @vite-ignore */ nodeEntry)) as NodeEntry;
    const server = await listen(config, createListener());
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : config.port;
    const url = `http://${HOST}:${port}`;
    const key = newAgentKey();
    setAgentKey(key);
    const forget = announceServer(config.dataDir, url, key);

    say(`Tailory ${__TAILORY_VERSION__} is running at ${url}`);
    say(`Data: ${config.dataDir}`);
    say(`Ready in ${Math.round(performance.now() - started)} ms. Press Ctrl+C to stop.`);

    const open = database;
    let stopping = false;
    const stop = () => {
      if (stopping) return;
      stopping = true;
      forget();
      server.close();
      server.closeAllConnections();
      open.close().finally(() => process.exit(0));
    };
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
    return undefined;
  } catch (error) {
    await database?.close().catch(() => {});
    fail(describeStartupError(error, config));
    return 1;
  }
};
