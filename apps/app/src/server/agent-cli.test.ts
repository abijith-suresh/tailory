import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { hostname, tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import {
  AGENT_KEY_HEADER,
  AGENT_NAME_HEADER,
  agentName,
  announceServer,
  type Io,
  runAgentCommand,
  runHelp,
  runningServer,
  serverFile,
} from "./agent-cli";
import { standardDataDir } from "./config";
import { databaseFile, openDatabase } from "./db";
import { resetRuntime, setAgentKey } from "./runtime";
import { driveResumeFlow, RESUME_TOOLS, type ToolAnswer } from "./testing/resume-flow";
import { startTestServer, type TestServer } from "./testing/server";

// `tailory <command>`: the command line agents use on this computer, sent to a running server or
// run in the data folder when none is running.

const KEY = "test-key-test-key-test-key";

/** Captures what a command prints. */
const capture = (stdin = "") => {
  const out: string[] = [];
  const err: string[] = [];
  const io: Io = {
    out: (text) => out.push(text),
    err: (text) => err.push(text),
    stdin: async () => stdin,
  };
  return { io, out, err };
};

/** A command's printed answer: a line, then the result as JSON. */
const parse = (text: string) => JSON.parse(text.slice(text.indexOf("\n") + 1));

const tempHome = () => mkdtempSync(path.join(tmpdir(), "tailory-cli-"));

describe("a running server", () => {
  let server: TestServer;

  beforeAll(async () => {
    server = await startTestServer();
    setAgentKey(KEY);
  });
  afterAll(() => server.close());

  const send = (name: string, input: unknown, headers: Record<string, string> = {}) =>
    fetch(`${server.url}/cli/${name}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        [AGENT_KEY_HEADER]: KEY,
        [AGENT_NAME_HEADER]: "Claude Code",
        ...headers,
      },
      body: JSON.stringify(input),
    });

  // It draws several PDFs, which takes seconds on a busy computer.
  it("drives the whole resume flow as the agent that ran the commands", {
    timeout: 30_000,
  }, async () => {
    const call = async (name: string, args: Record<string, unknown> = {}): Promise<ToolAnswer> => {
      const response = await send(name, args);
      const body = (await response.json()) as { text?: string; error?: string };
      return response.ok
        ? { isError: false, text: body.text ?? "", data: parse(body.text ?? "") }
        : { isError: true, text: body.error ?? "", data: null };
    };
    await driveResumeFlow(call, server, { actorClient: "Claude Code" });
  });

  it("refuses a command without the key, or with the wrong one", async () => {
    expect((await send("get_profile", {}, { [AGENT_KEY_HEADER]: "" })).status).toBe(403);
    expect((await send("get_profile", {}, { [AGENT_KEY_HEADER]: "nope" })).status).toBe(403);
  });

  it("refuses a web page's request", async () => {
    expect((await send("get_profile", {}, { origin: "http://evil.example" })).status).toBe(403);
  });

  it("answers an unknown command and bad input with what to do", async () => {
    const unknown = await send("make_coffee", {});
    expect(unknown.status).toBe(400);
    expect(((await unknown.json()) as { error: string }).error).toContain("tailory help");
    const bad = await send("get_application", { id: 7 });
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { error: string }).error).toContain("→ at id");
  });

  it("says so when the disk is full", async () => {
    // As small as the database already is, so SQLite fails the way it does on a full disk.
    server.db.exec("PRAGMA max_page_count = 1");
    try {
      const response = await send("update_profile", { basics: { summary: "x".repeat(4_000) } });
      const { error } = (await response.json()) as { error: string };
      expect(error).toContain("The disk is full");
    } finally {
      server.db.exec("PRAGMA max_page_count = 1000000");
    }
  });

  it("sends `tailory <command>` to the server named in server.json", async () => {
    const home = tempHome();
    const env = { XDG_DATA_HOME: home, TAILORY_AGENT: "Codex" };
    const dataDir = standardDataDir(process.platform, env, "/nowhere");
    // The server holds the folder it announces itself in.
    const held = openDatabase(dataDir);
    const forget = announceServer(dataDir, server.url, KEY);
    try {
      const { io, out, err } = capture('{"archived":"include"}');
      expect(await runAgentCommand(["list-applications", "--input", "-"], env, io)).toBe(0);
      expect(err).toEqual([]);
      expect(parse(out.join("")).applications.length).toBeGreaterThan(0);
    } finally {
      forget();
      held.close();
      rmSync(home, { recursive: true, force: true });
    }
    expect(existsSync(serverFile(dataDir))).toBe(false);
  });
});

describe("runningServer", () => {
  const dataDir = tempHome();
  afterAll(() => rmSync(dataDir, { recursive: true, force: true }));

  const good = {
    pid: process.pid,
    hostname: hostname(),
    url: "http://127.0.0.1:4413",
    key: KEY,
    background: true,
  };
  const write = (info: object) => writeFileSync(serverFile(dataDir), JSON.stringify(info));

  it("trusts server.json only while a process has the data open", () => {
    write(good);
    expect(runningServer(dataDir)).toBeNull();
    const db = openDatabase(dataDir);
    expect(runningServer(dataDir)).toEqual(good);
    db.close();
    // As after a crash, when the pid in a leftover server.json belongs to another program.
    expect(runningServer(dataDir)).toBeNull();
  });

  it("ignores server.json pointing anywhere but 127.0.0.1, or shaped wrong", () => {
    const db = openDatabase(dataDir);
    for (const changed of [
      { url: "http://evil.example:4413" },
      { url: "http://localhost:4413" },
      { url: "https://127.0.0.1:4413" },
      { url: "http://127.0.0.1:4413/elsewhere" },
      { url: "http://127.0.0.1:4413@evil.example" },
      { url: "http://127.0.0.1:99999" },
      { url: "http://127.0.0.1:0" },
      { key: "short" },
      { key: "has a newline\nx-other: header" },
      { background: "yes" },
      { pid: 1.5 },
      { pid: "1" },
    ]) {
      write({ ...good, ...changed });
      expect(runningServer(dataDir), JSON.stringify(changed)).toBeNull();
    }
    for (const text of ["null", "[]", '"text"', "7", "{"]) {
      write(good);
      writeFileSync(serverFile(dataDir), text);
      expect(runningServer(dataDir), text).toBeNull();
    }
    db.close();
  });
});

describe("with no server running", () => {
  const home = tempHome();
  const env = { XDG_DATA_HOME: home };
  afterAll(() => {
    resetRuntime();
    rmSync(home, { recursive: true, force: true });
  });

  it("opens the data folder itself, runs, and lets it go", async () => {
    const first = capture();
    const input = JSON.stringify({ basics: { name: "Ada Example" } });
    expect(await runAgentCommand(["update-profile", "--input", input], env, first.io)).toBe(0);
    expect(first.out.join("")).toContain("http://127.0.0.1:4413/profile");

    // The lock was let go, so the next command opens the folder again.
    const second = capture();
    expect(await runAgentCommand(["get_profile"], env, second.io)).toBe(0);
    expect(parse(second.out.join("")).profile.basics.name).toBe("Ada Example");
  });

  it("starts empty beside an earlier version's data, and says where that is, once", async () => {
    const older = tempHome();
    const olderEnv = { XDG_DATA_HOME: older };
    const dataDir = standardDataDir(process.platform, olderEnv, "/nowhere");
    const folder = path.join(dataDir, "database");
    mkdirSync(folder, { recursive: true });
    writeFileSync(path.join(folder, "PG_VERSION"), "17\n");
    try {
      const first = capture();
      expect(await runAgentCommand(["get-profile"], olderEnv, first.io)).toBe(0);
      expect(first.err.join("")).toContain(folder);

      const second = capture();
      expect(await runAgentCommand(["get-profile"], olderEnv, second.io)).toBe(0);
      expect(second.err).toEqual([]);
      expect(readdirSync(folder)).toEqual(["PG_VERSION"]);
      expect(readFileSync(path.join(folder, "PG_VERSION"), "utf8")).toBe("17\n");
    } finally {
      rmSync(older, { recursive: true, force: true });
    }
  });

  it("names a data file it can't read, and leaves it alone", async () => {
    const damaged = tempHome();
    const damagedEnv = { XDG_DATA_HOME: damaged };
    const dataDir = standardDataDir(process.platform, damagedEnv, "/nowhere");
    try {
      openDatabase(dataDir).close();
      const file = databaseFile(dataDir);
      const truncated = readFileSync(file).subarray(0, 5_000);
      for (const content of [Buffer.from("not a database ".repeat(500)), truncated]) {
        writeFileSync(file, content);
        const { io, err } = capture();
        expect(await runAgentCommand(["get-profile"], damagedEnv, io)).toBe(1);
        expect(err).toEqual([expect.stringContaining(`can't read ${file}`)]);
        expect(readFileSync(file).equals(content)).toBe(true);
      }
    } finally {
      rmSync(damaged, { recursive: true, force: true });
    }
  });

  it("asks for the app to be running before it hands out a download link", async () => {
    const { io, err } = capture();
    expect(await runAgentCommand(["export-resume"], env, io)).toBe(1);
    expect(err.join("")).toContain("Start it with tailory");
  });

  it("says what is wrong with the input", async () => {
    const bad = capture();
    expect(await runAgentCommand(["get-application", "--input", "{oops"], env, bad.io)).toBe(1);
    expect(bad.err.join("")).toContain("isn't valid JSON");

    const missing = capture();
    expect(await runAgentCommand(["get-application"], env, missing.io)).toBe(1);
    expect(missing.err.join("")).toContain("tailory help get-application");
  });
});

describe("the command line", () => {
  afterEach(() => resetRuntime());

  it("lists every command, and each one's input", () => {
    const list = capture();
    expect(runHelp([], list.io, "USAGE")).toBe(0);
    const text = list.out.join("");
    expect(text.startsWith("USAGE")).toBe(true);
    for (const tool of RESUME_TOOLS) expect(text).toContain(tool.replaceAll("_", "-"));

    const one = capture();
    expect(runHelp(["tailor-application"], one.io, "")).toBe(0);
    expect(one.out.join("")).toContain('"pageTarget"');

    const unknown = capture();
    expect(runHelp(["make-coffee"], unknown.io, "")).toBe(2);
  });

  it("refuses unknown commands and options before touching any data", async () => {
    const unknown = capture();
    expect(await runAgentCommand(["make-coffee"], {}, unknown.io)).toBe(2);
    expect(unknown.err.join("")).toContain("tailory help");

    const option = capture();
    expect(await runAgentCommand(["get-profile", "--force"], {}, option.io)).toBe(2);
    expect(option.err.join("")).toContain("Unknown option --force");
  });

  it("names the agent from its environment", () => {
    expect(agentName({ TAILORY_AGENT: "My bot", CLAUDECODE: "1" })).toBe("My bot");
    expect(agentName({ CLAUDECODE: "1" })).toBe("Claude Code");
    expect(agentName({ CODEX_SANDBOX: "seatbelt" })).toBe("Codex");
    expect(agentName({ GEMINI_CLI: "1" })).toBe("Gemini CLI");
    expect(agentName({})).toBe("Tailory CLI");
  });
});
