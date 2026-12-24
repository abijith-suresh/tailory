import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { vi } from "vitest";

import { main } from "../../client/commands";
import type { ServerInfo } from "../../protocol";
import { build, resolveConfig, serverFile } from "../../shared/runtime";
import { type Db, openDatabase } from "../db";
import { DOWNLOAD_PATH, handleDownload } from "../downloads";
import { createTailoryServer } from "../http";
import { resetState, setState } from "../state";

// Tailory's real HTTP server on a fresh data folder, announced in server.json so that `tailory`
// commands find it. Pages aren't rendered: downloads work, and any other page is a 404.

const page = async (req: IncomingMessage, res: ServerResponse) => {
  const url = new URL(req.url ?? "/", `http://${req.headers.host}`);
  const response = url.pathname.startsWith(DOWNLOAD_PATH)
    ? await handleDownload(new Request(url, { method: req.method }))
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
  setState({ port: 0, dataDir }, db);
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
  const info: ServerInfo = { pid: process.pid, url, key, build };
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

/** Runs `tailory <args>` as the agent `TAILORY_AGENT` names. */
export const tailory = async (args: string[], agent = "Claude Code") => {
  let out = "";
  let err = "";
  try {
    await main(
      args,
      { ...process.env, TAILORY_AGENT: agent },
      {
        out: (text) => {
          out += text;
        },
        err: (text) => {
          err += text;
        },
      }
    );
    const start = out.indexOf("\n{") + 1;
    return { ok: true, out, err, data: start ? JSON.parse(out.slice(start)) : null };
  } catch (error) {
    return { ok: false, out, err: (error as Error).message, data: null };
  }
};
