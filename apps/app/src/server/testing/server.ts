import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { expect, vi } from "vitest";

import { main } from "../../client/commands";
import { type Failure, PRESENCE_PATH, type ServerInfo } from "../../protocol";
import type { CommandName } from "../../shared/commands";
import { build, resolveConfig, serverFile, version } from "../../shared/runtime";
import { type Db, openDatabase } from "../db";
import { DOWNLOAD_PATH, handleDownload } from "../downloads";
import { createTailoryServer } from "../http";
import { checkIn } from "../presence";
import { resetState, setState } from "../state";
import { argumentsFor } from "./arguments";

// Tailory's real HTTP server on a fresh data folder, announced in server.json so that `tailory`
// commands find it. Pages aren't rendered: downloads and checking in work, and any other page is a 404.

const page = async (req: IncomingMessage, res: ServerResponse) => {
  const url = new URL(req.url ?? "/", `http://${req.headers.host}`);
  const response = url.pathname.startsWith(DOWNLOAD_PATH)
    ? await handleDownload(new Request(url, { method: req.method }))
    : url.pathname === PRESENCE_PATH
      ? Response.json(checkIn())
      : new Response("Not found", { status: 404 });
  res.writeHead(response.status, Object.fromEntries(response.headers));
  if (response.body) Readable.fromWeb(response.body as never).pipe(res);
  else res.end();
};

export type TestServer = {
  url: string;
  db: Db;
  key: string;
  dataDir: string;
  stop: () => Promise<void>;
  close: () => Promise<void>;
};

/** Points every folder the data folder could be in at a new one, for this test file. */
export const useTemporaryHome = () => {
  const home = mkdtempSync(path.join(tmpdir(), "tailory-test-"));
  for (const name of ["HOME", "XDG_DATA_HOME", "LOCALAPPDATA"]) vi.stubEnv(name, home);
  const { dataDir } = resolveConfig(process.env);
  return { home, dataDir };
};

export const startTestServer = async (
  options: { app?: typeof page; idleMs?: number; stopLimitMs?: number } = {}
): Promise<TestServer> => {
  const { home, dataDir } = useTemporaryHome();
  const db = openDatabase(dataDir);
  resetState();
  setState({ port: 0, portAsked: true, dataDir }, db);
  const { server, key, stop } = createTailoryServer({
    app: options.app ?? page,
    clientDir: fileURLToPath(new URL("../../../public", import.meta.url)),
    close: () => {
      rmSync(serverFile(dataDir));
      db.close();
    },
    idleMs: options.idleMs,
    stopLimitMs: options.stopLimitMs,
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const info: ServerInfo = { pid: process.pid, url, key, build, version };
  writeFileSync(serverFile(dataDir), JSON.stringify(info));

  return {
    url,
    db,
    key,
    dataDir,
    stop,
    close: async () => {
      await stop();
      resetState();
      vi.unstubAllEnvs();
      rmSync(home, { recursive: true, force: true });
    },
  };
};

/** Runs `tailory <args>` with `piped` on its standard input. Returns its answer, or its text. */
export const tailory = async (args: string[], piped?: string | Uint8Array | Readable) => {
  const printed = { out: "", err: "" };
  const stdin = piped instanceof Readable ? piped : Readable.from(piped ? [piped] : []);
  const code = await main(
    args,
    { TAILORY_AGENT: "Claude Code", ...process.env },
    {
      out: (text) => {
        printed.out += text;
      },
      err: (text) => {
        printed.err += text;
      },
      stdin: () => stdin,
    }
  );
  return { code, ...printed };
};

/** What a command answered: its data, or its error. */
// biome-ignore lint/suspicious/noExplicitAny: the tests read whatever each command answers
export type Answer = { ok: boolean; data: any; error: Failure };

/** Runs one command with `input` given as an agent would type it. */
export const command = async (
  name: CommandName,
  input: Record<string, unknown> = {}
): Promise<Answer> => {
  const { code, out } = await tailory([...name.split(" "), ...argumentsFor(name, input)]);
  const answer: Answer = JSON.parse(out);
  expect(code).toBe(answer.ok ? 0 : 1);
  return answer;
};

/** Runs a command that must work, and returns its data. */
export const works = async (name: CommandName, input?: Record<string, unknown>) => {
  const { ok, data, error } = await command(name, input);
  expect(ok, `${name}: ${error?.message}`).toBe(true);
  return data;
};

/** Runs a command that must be refused, and returns its error as one text. */
export const refused = async (name: CommandName, input?: Record<string, unknown>) => {
  const { ok, error } = await command(name, input);
  expect(ok, `${name} was not refused`).toBe(false);
  expect(error).toEqual({
    reason: expect.any(String),
    message: expect.stringMatching(/./),
    action: expect.stringMatching(/./),
  });
  return `${error.reason}: ${error.message} ${error.action}`;
};
