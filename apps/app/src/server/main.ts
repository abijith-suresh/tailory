import { openSync, rmSync, writeFileSync, writeSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { HOST, IDLE_MS, type ServerInfo, STOP_LIMIT_MS } from "../protocol";
import { localCommand } from "../shared/agent-prompt";
import {
  build,
  type Config,
  logFile,
  Problem,
  readServer,
  serverFile,
  version,
} from "../shared/runtime";
import { DataInUse, type Db, explainDataError, openDatabase } from "./db";
import { setState } from "./state";

// The server: one process that has the data folder's database open and does all the work. Only the
// modules above load before it has the data, so a second server that can't have it leaves quickly.

export const help = async (tool?: string) => (await import("./help")).help(tool);

type NodeEntry = {
  createListener: (options: {
    static: boolean;
  }) => (req: IncomingMessage, res: ServerResponse) => Promise<void>;
};

/** Opens the data, waiting for a server that is stopping. Null when another one is running. */
const takeData = async ({ dataDir }: Config): Promise<Db | null> => {
  const deadline = Date.now() + STOP_LIMIT_MS + 5_000;
  for (;;) {
    try {
      return openDatabase(dataDir);
    } catch (error) {
      if (!(error instanceof DataInUse)) throw error;
      if (readServer(dataDir)?.build === build) return null;
      if (Date.now() > deadline) throw error;
    }
    await delay(25);
  }
};

const explainStartError = (error: unknown, config: Config): Error => {
  const { code, syscall } = error as NodeJS.ErrnoException;
  const another = `run ${localCommand(process.env, version)} ui --port <port>`;
  if (code === "EADDRINUSE") {
    return new Problem(`Port ${config.port} is already in use. To use another, ${another}.`);
  }
  // Node's own permission model names no system call.
  if (code === "ERR_ACCESS_DENIED" || (syscall === "listen" && code)) {
    return new Problem(
      `Tailory isn't allowed to listen on ${HOST}:${config.port} (${code}). Allow it to listen and connect on ${HOST}, this computer's own address, then try again. If only this port is refused, ${another}.`
    );
  }
  return explainDataError(error, config.dataDir) ?? (error as Error);
};

/** Sends what this process prints to the log: a background server has no terminal. */
const printToLog = (dataDir: string) => {
  const log = openSync(logFile(dataDir), "w", 0o600);
  const write = (text: string | Uint8Array) => {
    try {
      writeSync(log, text as string);
    } catch {
      // A full disk mustn't fail the work being logged.
    }
    return true;
  };
  process.stdout.write = write;
  process.stderr.write = write;
  process.on("uncaughtExceptionMonitor", (error) => console.error(error));
};

/** Starts the server and returns once it answers, or at once when another already runs here. */
export const serve = async (
  config: Config,
  options: { background: boolean; idleMs?: number }
): Promise<"started" | "already running"> => {
  const started = performance.now();
  let db: Db | null = null;
  try {
    db = await takeData(config);
    if (!db) return "already running";
    if (options.background) printToLog(config.dataDir);
    setState(config, db);
    const { createTailoryServer } = await import("./http");
    const nodeEntry = new URL("./node.js", import.meta.url).href;
    const { createListener } = (await import(/* @vite-ignore */ nodeEntry)) as NodeEntry;
    const data = db;
    const tailory = createTailoryServer({
      app: createListener({ static: false }),
      clientDir: fileURLToPath(new URL("../client", import.meta.url)),
      close: () => {
        rmSync(serverFile(config.dataDir), { force: true });
        data.close();
      },
      // In a terminal, whoever started it ends it.
      idleMs: options.background ? (options.idleMs ?? IDLE_MS) : undefined,
    });
    await new Promise<void>((resolve, reject) => {
      tailory.server.once("error", reject);
      tailory.server.listen(config.port, HOST, resolve);
    });
    const { port } = tailory.server.address() as AddressInfo;
    const info: ServerInfo = {
      pid: process.pid,
      url: `http://${HOST}:${port}`,
      key: tailory.key,
      build,
    };
    writeFileSync(serverFile(config.dataDir), JSON.stringify(info), { mode: 0o600 });

    console.log(`Tailory ${version} is running at ${info.url}`);
    console.log(`Data: ${config.dataDir}`);
    console.log(
      `Ready in ${Math.round(performance.now() - started)} ms.${options.background ? "" : " Press Ctrl+C to stop."}`
    );

    const stop = () => {
      if (!options.background && tailory.busy()) {
        console.log("Stopping once the work under way is done. Press Ctrl+C again to stop now.");
      }
      void tailory.stop();
    };
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
    void tailory.stopped.then(() => process.exit(0));
    return "started";
  } catch (error) {
    db?.close();
    throw explainStartError(error, config);
  }
};
