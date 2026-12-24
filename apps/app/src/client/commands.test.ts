import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, onTestFinished, vi } from "vitest";

import { AGENT_HEADER, KEY_HEADER } from "../protocol";
import { driveResumeFlow } from "../server/testing/resume-flow";
import {
  startTestServer,
  type TestServer,
  tailory,
  useTemporaryHome,
} from "../server/testing/server";
import { build, serverFile } from "../shared/runtime";
import { agentName } from "./commands";

// `tailory <command>` against the real HTTP server, in this process. The packed-app checks in
// scripts/ cover what needs a process of its own: starting, replacing and stopping the server.

describe("a running server", () => {
  let server: TestServer;
  beforeAll(async () => {
    server = await startTestServer();
  });
  afterAll(() => server.close());

  const send = (name: string, input: unknown, headers: Record<string, string> = {}) =>
    fetch(`${server.url}/cli/${name}`, {
      method: "POST",
      headers: { [KEY_HEADER]: server.key, [AGENT_HEADER]: "Claude Code", ...headers },
      body: JSON.stringify(input),
    });

  // It draws several PDFs, which takes seconds on a busy computer.
  it("drives the whole resume flow as the agent that ran the commands", {
    timeout: 30_000,
  }, async () => {
    await driveResumeFlow(
      async (name, args = {}) => {
        const command = name.replaceAll("_", "-");
        const { ok, out, err, data } = await tailory([command, "--input", JSON.stringify(args)]);
        return { isError: !ok, text: ok ? out : err, data };
      },
      server,
      { actorClient: "Claude Code" }
    );
  });

  it("refuses a request without the key, with the wrong one, or from a web page", async () => {
    expect((await send("get_profile", {}, { [KEY_HEADER]: "" })).status).toBe(403);
    expect((await send("get_profile", {}, { [KEY_HEADER]: "nope" })).status).toBe(403);
    expect((await send("get_profile", {}, { origin: "http://evil.example" })).status).toBe(403);
  });

  it("lets no page put it in a frame", async () => {
    for (const target of ["/", "/favicon.svg", "/no-such-page"]) {
      const { headers } = await fetch(server.url + target);
      expect(headers.get("content-security-policy"), target).toContain("frame-ancestors 'none'");
    }
  });

  it("says when the disk is full", async () => {
    // As small as the database already is, so SQLite fails the way it does on a full disk.
    server.db.exec("PRAGMA max_page_count = 1");
    onTestFinished(() => void server.db.exec("PRAGMA max_page_count = 1000000"));
    const input = JSON.stringify({ basics: { summary: "x".repeat(4_000) } });
    const { ok, err } = await tailory(["update-profile", "--input", input]);
    expect(ok).toBe(false);
    expect(err).toContain("The disk is full");
  });

  it("says what is wrong with the input", async () => {
    const wrong = async (...args: string[]) => (await tailory(args)).err;
    expect(await wrong("get-application", "--input", "{oops")).toContain("isn't valid JSON");
    expect(await wrong("get-application")).toContain("tailory help get-application");
    expect(await wrong("get-profile", "--input", "@no-such-file")).toContain(
      "Can't read no-such-file: there is no such file."
    );
    expect(await wrong("make-coffee")).toContain("tailory help");
    expect(await wrong("get-profile", "--force")).toContain("Unknown option --force");
    expect(await wrong("ui", "now")).toContain("Unexpected argument now");
  });

  it("names the agent from its environment", () => {
    expect(agentName({ TAILORY_AGENT: "My bot", CLAUDECODE: "1" })).toBe("My bot");
    expect(agentName({ CLAUDECODE: "1" })).toBe("Claude Code");
    expect(agentName({ CODEX_SANDBOX: "seatbelt" })).toBe("Codex");
    expect(agentName({ GEMINI_CLI: "1" })).toBe("Gemini CLI");
    expect(agentName({})).toBe("Tailory CLI");
  });
});

describe("a server that goes away", () => {
  /** A stand-in for the server, to break off at a chosen moment. Collects the input it gets. */
  const standIn = async (listen: (server: Server, inputs: string[]) => void) => {
    const { home, dataDir } = useTemporaryHome();
    const inputs: string[] = [];
    const server = createServer();
    listen(server, inputs);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(
      serverFile(dataDir),
      JSON.stringify({ pid: process.pid, url, key: "key", build })
    );
    writeFileSync(path.join(dataDir, "tailory.db"), "");
    onTestFinished(() => {
      server.close();
      vi.unstubAllEnvs();
      rmSync(home, { recursive: true, force: true });
    });
    return inputs;
  };

  const create = () => tailory(["create-application", "--input", '{"company":"A","role":"B"}']);

  it("is never sent a command twice once it has taken it on", async () => {
    const inputs = await standIn((server, inputs) => {
      server.on("checkContinue", (req, res) => {
        res.writeContinue();
        req.on("data", (chunk) => {
          inputs.push(String(chunk));
          req.socket.destroy();
        });
      });
    });
    const { ok, err } = await create();
    expect(ok).toBe(false);
    expect(err).toContain("check whether it was saved before you send it again");
    expect(inputs).toHaveLength(1);
  });

  it("gets the command again when it was stopping the first time", async () => {
    let asked = 0;
    const inputs = await standIn((server, inputs) => {
      server.on("checkContinue", (req, res) => {
        if (++asked < 3) return res.writeHead(503).end();
        res.writeContinue();
        req.on("data", (chunk) => inputs.push(String(chunk)));
        req.on("end", () => res.end('{"text":"Created."}'));
      });
    });
    expect(await create()).toMatchObject({ ok: true, out: "Created." });
    expect(inputs).toHaveLength(1);
  });
});
