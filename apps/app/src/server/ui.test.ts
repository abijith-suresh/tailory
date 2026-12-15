import { EventEmitter } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import { hostname, tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";

import { runningServer, serverFile } from "./agent-cli";
import type { Config } from "./config";
import { lockFile } from "./db";
import { lockHolder } from "./lock";
import { launchBackground, logFile, openInBrowser, runStop, runUi } from "./ui";

// `tailory ui` and `tailory stop`, with testing/fake-tailory.mjs standing in for the background
// Tailory: a real detached process that holds the lock and answers like the server, without a
// database. The packed-app check (scripts/launch-smoke.mjs) runs the real one.

const FAKE = fileURLToPath(new URL("./testing/fake-tailory.mjs", import.meta.url));

const homes: string[] = [];
afterEach(() => {
  for (const dataDir of homes.splice(0)) {
    const pid = lockHolder(lockFile(dataDir))?.pid ?? runningServer(dataDir)?.pid;
    if (pid) process.kill(pid);
    rmSync(dataDir, { recursive: true, force: true });
  }
});

const setup = (behaviour = "serve", extraEnv: Record<string, string> = {}) => {
  const dataDir = mkdtempSync(path.join(tmpdir(), "tailory-ui-"));
  homes.push(dataDir);
  const config: Config = { port: 0, dataDir };
  const out: string[] = [];
  const err: string[] = [];
  const io = { out: (line: string) => out.push(line), err: (line: string) => err.push(line) };
  const launch = vi.fn(() =>
    launchBackground(FAKE, config, { ...process.env, FAKE_TAILORY: behaviour, ...extraEnv })
  );
  return { dataDir, config, io, out, err, launch, options: { launch, command: "tailory" } };
};

describe("tailory ui", () => {
  it("starts Tailory in the background, finds it again, and stops it", async () => {
    const { dataDir, config, io, out, err, launch, options } = setup();

    expect(await runUi(config, false, io, options)).toBe(0);
    expect(err).toEqual([]);
    const info = runningServer(dataDir);
    expect(info?.background).toBe(true);
    expect(out[0]).toBe(`Tailory is running at ${info?.url}`);
    expect(out.join("\n")).toContain("tailory stop");
    expect(out.join("\n")).not.toContain(info?.key);

    // A second start reuses it.
    expect(await runUi(config, false, io, options)).toBe(0);
    expect(launch).toHaveBeenCalledTimes(1);
    expect(runningServer(dataDir)?.pid).toBe(info?.pid);

    expect(await runStop(config, io)).toBe(0);
    expect(existsSync(serverFile(dataDir))).toBe(false);
    expect(existsSync(lockFile(dataDir))).toBe(false);

    expect(await runStop(config, io)).toBe(0);
    expect(out.at(-1)).toBe("Tailory isn't running.");
  });

  it("finds a Tailory running in a terminal, and leaves it for Ctrl+C", async () => {
    const { dataDir, config, io, out, err, launch, options } = setup("foreground");
    expect(await runUi(config, false, io, options)).toBe(0);
    expect(out.join("\n")).toContain("Ctrl+C");

    expect(await runStop(config, io)).toBe(1);
    expect(err.join("\n")).toContain("Ctrl+C");
    expect(runningServer(dataDir)).not.toBeNull();
    expect(launch).toHaveBeenCalledTimes(1);
  });

  it("reports why the background Tailory failed to start", async () => {
    const { dataDir, config, io, err, options } = setup("fail");
    expect(await runUi(config, false, io, options)).toBe(1);
    expect(err.join("\n")).toContain("Port 4413 is already in use");
    expect(readFileSync(logFile(dataDir), "utf8")).toContain("already in use");
  });

  it("gives up waiting on a Tailory that never answers", async () => {
    const { config, io, err, options } = setup("hang");
    expect(await runUi(config, false, io, { ...options, timeoutMs: 1_000 })).toBe(1);
    expect(err.join("\n")).toContain("hasn't answered");
  });

  it("says when stopping waits for work under way", async () => {
    const { dataDir, config, io, out, options } = setup("serve", { FAKE_WAITING: "1" });
    expect(await runUi(config, false, io, options)).toBe(0);
    const { pid } = runningServer(dataDir) ?? {};
    expect(await runStop(config, io)).toBe(0);
    expect(out.at(-1)).toContain("work under way");
    await vi.waitFor(() => expect(lockHolder(lockFile(dataDir))?.pid).not.toBe(pid));
  });

  it("opens the browser with --open, and says so when it can't", async () => {
    const { config, io, out, err, options } = setup();
    const openUrl = vi.fn(async () => false);
    expect(await runUi(config, true, io, { ...options, openUrl })).toBe(0);
    const url = runningServer(config.dataDir)?.url;
    expect(openUrl).toHaveBeenCalledWith(url);
    expect(out[0]).toContain(url);
    expect(err).toEqual(["Couldn't open a browser. Open the address above."]);
  });
});

describe("a stale server.json", () => {
  // server.json and the lock name a process that is running (this test's parent), as after
  // Tailory crashed and its pid was reused, and something else now listens on the port.
  const servers: ReturnType<typeof createServer>[] = [];
  afterEach(() => {
    for (const server of servers.splice(0)) server.close();
  });
  const serve = async (handler: Parameters<typeof createServer>[1]) => {
    const server = createServer(handler);
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  };
  const stale = (url: string, background = true) => {
    const { dataDir, config, io, err, launch, options } = setup();
    const pid = process.ppid;
    writeFileSync(lockFile(dataDir), JSON.stringify({ pid, hostname: hostname() }));
    const key = "stale-key-stale-key-stale-key-st";
    writeFileSync(
      serverFile(dataDir),
      JSON.stringify({ pid, hostname: hostname(), url, key, background })
    );
    // The test's parent holds that lock only on paper; afterEach mustn't end it.
    homes.pop();
    return { dataDir, config, io, err, launch, options, key };
  };

  it("never opens or stops another app on the port", async () => {
    const url = await serve((_req, res) => res.writeHead(204).end());
    const { dataDir, config, io, err, launch, options } = stale(url);
    try {
      const openUrl = vi.fn(async () => true);
      expect(await runUi(config, true, io, { ...options, openUrl })).toBe(1);
      expect(openUrl).not.toHaveBeenCalled();
      expect(launch).not.toHaveBeenCalled();
      expect(err.join("\n")).toContain("doesn't answer");

      expect(await runStop(config, io)).toBe(1);
      expect(err.at(-1)).not.toMatch(/process|kill|end /i);
    } finally {
      rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it("doesn't follow a redirect with the key", async () => {
    const elsewhere: IncomingHttpHeaders[] = [];
    const target = await serve((req, res) => {
      elsewhere.push(req.headers);
      res.writeHead(204).end();
    });
    const url = await serve((_req, res) =>
      res.writeHead(307, { location: `${target}/presence` }).end()
    );
    const { dataDir, config, io, options } = stale(url);
    try {
      expect(await runUi(config, false, io, options)).toBe(1);
      expect(await runStop(config, io)).toBe(1);
      expect(elsewhere).toEqual([]);
    } finally {
      rmSync(dataDir, { recursive: true, force: true });
    }
  });
});

describe("openInBrowser", () => {
  const opener = (outcome: (child: EventEmitter) => void) => {
    const calls: [string, string[]][] = [];
    const run = ((command: string, args: string[]) => {
      calls.push([command, args]);
      const child = Object.assign(new EventEmitter(), { unref: () => {} });
      queueMicrotask(() => outcome(child));
      return child;
    }) as never;
    return { calls, run };
  };
  const url = "http://127.0.0.1:4413";

  it("uses each platform's opener", async () => {
    const { calls, run } = opener((child) => child.emit("exit", 0));
    expect(await openInBrowser(url, "linux", run)).toBe(true);
    expect(await openInBrowser(url, "darwin", run)).toBe(true);
    expect(await openInBrowser(url, "win32", run)).toBe(true);
    expect(calls).toEqual([
      ["xdg-open", [url]],
      ["open", [url]],
      ["rundll32.exe", ["url.dll,FileProtocolHandler", url]],
    ]);
  });

  it("fails when the opener is missing or fails", async () => {
    const missing = opener((child) => child.emit("error", new Error("spawn xdg-open ENOENT")));
    expect(await openInBrowser(url, "linux", missing.run)).toBe(false);
    const failed = opener((child) => child.emit("exit", 3));
    expect(await openInBrowser(url, "linux", failed.run)).toBe(false);
    const thrown = (() => {
      throw new Error("nope");
    }) as never;
    expect(await openInBrowser(url, "linux", thrown)).toBe(false);
  });

  it("doesn't wait for an opener that stays open", async () => {
    vi.useFakeTimers();
    try {
      const { run } = opener(() => {});
      const opened = openInBrowser(url, "linux", run);
      await vi.advanceTimersByTimeAsync(2_000);
      expect(await opened).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
