import { readFileSync } from "node:fs";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { homedir } from "node:os";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";

import {
  announceServer,
  newAgentKey,
  runAgentCommand,
  runHelp,
  runningServer,
} from "./server/agent-cli";
import {
  type Config,
  ConfigError,
  HOST,
  parseCommand,
  SERVER_COMMANDS,
  standardDataDir,
  USAGE,
} from "./server/config";
import { localCommand } from "./server/connect";
import { type Db, explainDataError, olderDataNotice, openDatabase } from "./server/db";
import { createTailoryServer, IDLE_EXIT_MS, type Requests, watchIdle } from "./server/lifecycle";
import { setAgentKey, setRuntime } from "./server/runtime";
import {
  installSkill,
  maybePromptForSkillInstall,
  readSkillPreference,
  runSkillCommand,
  writeSkillPreference,
} from "./server/skill";
import { BACKGROUND_ENV, launchBackground, runStop, runUi } from "./server/ui";
import { runUpdateCommand } from "./server/update";

declare const __TAILORY_VERSION__: string;

type NodeListener = (req: IncomingMessage, res: ServerResponse) => Promise<void>;
type NodeEntry = { createListener: () => NodeListener };

const say = (line: string) => process.stdout.write(`${line}\n`);
const fail = (line: string) => process.stderr.write(`${line}\n`);
const terminal = { out: say, err: fail };

/** The bin this build runs from (dist/server/main.js is two folders below the package). */
const binPath = () => fileURLToPath(new URL("../../bin/tailory.mjs", import.meta.url));

const listen = (config: Config, listener: NodeListener, stop: () => (() => void) | undefined) =>
  new Promise<{ server: Server; requests: Requests }>((resolve, reject) => {
    const { server, requests } = createTailoryServer((req, res) => void listener(req, res), stop);
    server.once("error", reject);
    server.listen(config.port, HOST, () => {
      server.off("error", reject);
      resolve({ server, requests });
    });
  });

const describeStartupError = (error: unknown, config: Config): string => {
  const { code, syscall } = error as NodeJS.ErrnoException;
  if (code === "EADDRINUSE") {
    return `Port ${config.port} is already in use. Pick another with --port.`;
  }
  if (syscall === "listen" && (code === "EACCES" || code === "EPERM")) {
    return `Not allowed to listen on ${HOST}:${config.port}. Pick another port with --port.`;
  }
  return (
    explainDataError(error, config.dataDir)?.message ??
    `Tailory could not start: ${(error as Error).stack ?? String(error)}`
  );
};

/**
 * The one-time offer to install the agent skill, after a successful command finishes. Never
 * prompts scripts, agents in a PTY, or after `stop`/a failed command. EOF and the 60-second
 * timeout resolve to null — no answer, so nothing is installed or stored; only an explicit
 * Enter, `y`, or `yes` (the readline question callback) counts as yes.
 */
const offerSkillInstall = async (argv: string[], env: Record<string, string | undefined>) => {
  const dataDir = standardDataDir(process.platform, env, homedir());
  await maybePromptForSkillInstall({
    argv,
    env,
    stdinIsTTY: process.stdin.isTTY ?? false,
    stdoutIsTTY: process.stdout.isTTY ?? false,
    // The question is written to stderr, keeping stdout for the command's own output.
    stderrIsTTY: process.stderr.isTTY ?? false,
    hasStoredPreference: readSkillPreference(dataDir) !== null,
    ask: (question, timeoutMs) =>
      new Promise<string | null>((resolve) => {
        const rl = createInterface({ input: process.stdin, output: process.stderr });
        let settled = false;
        const done = (answer: string | null) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          rl.close();
          resolve(answer);
        };
        const timer = setTimeout(() => done(null), timeoutMs);
        // Only the question promise resolving (Enter/`y`/`yes` typed) is an answer. EOF/Ctrl-D
        // closes the interface without resolving it, and the timeout closes it ourselves: both
        // count as no answer (null), never as "".
        rl.question(question).then(
          (answer) => done(answer),
          () => done(null)
        );
        rl.on("close", () => done(null));
      }),
    install: () => installSkill({ dataDir, cliVersion: __TAILORY_VERSION__, interactive: true }),
    decline: () =>
      writeSkillPreference(dataDir, {
        choice: "declined",
        version: __TAILORY_VERSION__,
        at: new Date().toISOString(),
      }),
    err: fail,
  });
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
    const code =
      first === "help" ? runHelp(argv.slice(1), io, USAGE) : await runAgentCommand(argv, env, io);
    if (code === 0) await offerSkillInstall(argv, env);
    return code;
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
      const code = await runUi(config, command.open, terminal, {
        launch: () => launchBackground(binPath(), config, env),
        command: localCommand(env, __TAILORY_VERSION__),
      });
      if (code === 0) await offerSkillInstall(argv, env);
      return code;
    }
    if (command.kind === "stop") {
      return runStop(command.config, terminal);
    }
    if (command.kind === "skill") {
      return runSkillCommand(command.args, {
        cliVersion: __TAILORY_VERSION__,
        dataDir: standardDataDir(process.platform, env, homedir()),
        home: homedir(),
        env,
        stdinIsTTY: process.stdin.isTTY ?? false,
        stdoutIsTTY: process.stdout.isTTY ?? false,
        io: terminal,
      });
    }
    if (command.kind === "update") {
      return runUpdateCommand(command.args, {
        env,
        installedVersion: __TAILORY_VERSION__,
        io: terminal,
      });
    }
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
  let db: Db | undefined;
  try {
    const running = runningServer(config.dataDir);
    if (running?.background) {
      fail(
        `Tailory is already running in the background at ${running.url}. Open that address, or stop it with ${localCommand(env, __TAILORY_VERSION__)} stop first.`
      );
      return 1;
    }
    const notice = olderDataNotice(config.dataDir);
    const open = openDatabase(config.dataDir);
    db = open;
    // Before anything else can fail: once the new database exists, it isn't said again.
    if (notice) say(notice);
    setRuntime(config, open);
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
          open.close();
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
    // The server is already answering; a terminal user gets the one-time skill offer now.
    await offerSkillInstall(argv, env);
    return undefined;
  } catch (error) {
    db?.close();
    fail(describeStartupError(error, config));
    return 1;
  }
};
