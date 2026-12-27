import { randomBytes, timingSafeEqual } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";
import { text } from "node:stream/consumers";

import {
  AGENT_HEADER,
  AGENT_PATH,
  KEY_HEADER,
  PRESENCE_PATH,
  type Reason,
  type Reply,
  STOP_LIMIT_MS,
  STOP_PATH,
  type StopReply,
} from "../protocol";
import { isServerCommand, whenUnsure } from "../shared/commands";
import { Problem } from "../shared/runtime";
import { localRequestRejection } from "./loopback";
import { runTool } from "./tools";

type Listener = (req: IncomingMessage, res: ServerResponse) => unknown;

const TYPES: Record<string, string> = {
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".woff2": "font/woff2",
};

/** The browser's files, read once: an update can replace them on disk while the server runs. */
const loadFiles = (root: string) => {
  const files = new Map<string, { type: string; body: Buffer }>();
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    const type = TYPES[path.extname(entry.name)];
    if (!type || !entry.isFile()) continue;
    const file = path.join(entry.parentPath, entry.name);
    const url = `/${path.relative(root, file).replaceAll("\\", "/")}`;
    files.set(url, { type, body: readFileSync(file) });
  }
  return files;
};

const json = (res: ServerResponse, status: number, body: Reply | StopReply) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};

const refuse = (
  res: ServerResponse,
  status: number,
  reason: Reason,
  message: string,
  action: string
) => json(res, status, { ok: false, error: { reason, message, action } });

/** Runs the command the path names, such as profile/get, with the body as its input. */
const answerCommand = async (req: IncomingMessage, res: ServerResponse, target: string) => {
  const name = target.replace("/", " ");
  if (!isServerCommand(name)) {
    return refuse(res, 404, "usage", `There is no command "${name}".`, "Run `tailory help`.");
  }
  const input = JSON.parse(await text(req));
  try {
    const agent = String(req.headers[AGENT_HEADER] || "Tailory CLI");
    const data = await runTool(name, input, { origin: `http://${req.headers.host}`, agent });
    json(res, 200, { ok: true, data });
  } catch (error) {
    if (error instanceof Problem) {
      return refuse(res, 400, error.reason, error.message, error.action);
    }
    console.error(error);
    const failed = `Tailory failed: ${(error as Error).message}`;
    refuse(res, 500, "failed", failed, whenUnsure(name, input.id));
  }
};

/**
 * Tailory's HTTP server: the loopback check ahead of everything, then the browser's files, the
 * `tailory` command's requests, and the web app. It stops when asked or when nothing has used it
 * for a while, always after finishing the requests under way.
 */
export const createTailoryServer = (options: {
  /** Renders pages and runs their server functions. */
  app: Listener;
  clientDir: string;
  /** Lets go of the data. Runs once, when no work is left. */
  close: () => void;
  /** Stops once nothing has used it for this long. Never, if left out. */
  idleMs?: number;
  stopLimitMs?: number;
}) => {
  const key = randomBytes(24).toString("base64url");
  const files = loadFiles(options.clientDir);
  const active = new Set<ServerResponse>();
  const stopReplies: ServerResponse[] = [];
  let stopping = false;
  let onDrained: (() => void) | undefined;

  const hasKey = (req: IncomingMessage) => {
    const sent = Buffer.from(String(req.headers[KEY_HEADER]));
    return sent.length === key.length && timingSafeEqual(sent, Buffer.from(key));
  };

  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    res.setHeader("content-security-policy", "frame-ancestors 'none'");
    res.setHeader("x-content-type-options", "nosniff");
    const reason = localRequestRejection({ host: req.headers.host, origin: req.headers.origin });
    if (reason) {
      return refuse(
        res,
        403,
        "blocked",
        `${reason}. Tailory only answers on this computer.`,
        "Run `tailory ui` to open it."
      );
    }
    const target = (req.url ?? "/").split("?", 1)[0] as string;
    const command = target.startsWith(AGENT_PATH);
    if (command || target === STOP_PATH) {
      const use = "Use the `tailory` command.";
      if (req.method !== "POST") return refuse(res, 405, "usage", "Method not allowed.", use);
      if (!hasKey(req)) return refuse(res, 403, "blocked", "Wrong or missing key.", use);
    }
    if (target === STOP_PATH) {
      if (req.headers.expect) res.writeContinue();
      if (!stopping) console.error("Stopping: another tailory command asked for it.");
      stopReplies.push(res);
      void stop();
      return;
    }
    if (stopping) {
      res.setHeader("connection", "close");
      return refuse(
        res,
        503,
        "busy",
        "Tailory is stopping.",
        "Run `tailory ui` to start it again."
      );
    }

    // From here the request counts as work: the server doesn't stop before it is answered.
    active.add(res);
    res.once("close", () => {
      active.delete(res);
      idleTicks = 0;
      if (active.size === 0) onDrained?.();
    });
    if (req.headers.expect) res.writeContinue();

    if (target === PRESENCE_PATH) return res.writeHead(204).end();
    if (command) return answerCommand(req, res, target.slice(AGENT_PATH.length));
    const file = files.get(target);
    if (file && (req.method === "GET" || req.method === "HEAD")) {
      res.writeHead(200, {
        "content-type": file.type,
        "content-length": file.body.length,
        // Files under /assets/ have a hash of their content in their name.
        "cache-control": target.startsWith("/assets/")
          ? "public, max-age=31536000, immutable"
          : "no-cache",
      });
      return res.end(req.method === "HEAD" ? undefined : file.body);
    }
    await options.app(req, res);
  };

  const listener = (req: IncomingMessage, res: ServerResponse) => {
    handle(req, res).catch((error) => {
      console.error(error);
      if (res.headersSent) res.destroy();
      else refuse(res, 500, "failed", `Tailory failed: ${(error as Error).message}`, "Try again.");
    });
  };
  const server = createServer(listener);
  // Without this, Node gives the go-ahead before `handle` has decided.
  server.on("checkContinue", listener);

  /** Settles once the data is closed and the last answers are sent. */
  const { promise: stopped, resolve: ended } = Promise.withResolvers<void>();
  const stop = () => {
    if (stopping) return stopped;
    stopping = true;
    clearInterval(idle || undefined);
    const finish = () => {
      clearTimeout(limit);
      onDrained = undefined;
      const unfinished = active.size;
      // The port goes before the data: the next server listens as soon as it has the data.
      server.close(() => ended());
      options.close();
      for (const res of stopReplies) json(res, 200, { unfinished });
      for (const res of active) res.destroy();
      setTimeout(ended, 1_000);
    };
    const limit = setTimeout(finish, options.stopLimitMs ?? STOP_LIMIT_MS);
    onDrained = finish;
    if (active.size === 0) finish();
    return stopped;
  };

  // Counts quiet ticks rather than comparing times. While the computer sleeps no ticks pass, so
  // waking up can't end a server whose tab hasn't had the chance to check in.
  const IDLE_TICKS = 30;
  let idleTicks = 0;
  const idle =
    options.idleMs &&
    setInterval(() => {
      if (active.size > 0 || ++idleTicks < IDLE_TICKS) return;
      console.error("Stopping: nothing has used Tailory for a while.");
      void stop();
    }, options.idleMs / IDLE_TICKS).unref(); // The open port alone keeps the process running.

  return { server, key, stop, stopped, busy: () => active.size > 0 };
};
