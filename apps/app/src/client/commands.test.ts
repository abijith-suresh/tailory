import { execFileSync } from "node:child_process";
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";

import { RESUME_SECTION_KEYS } from "@tailory/core";
import { afterAll, beforeAll, describe, expect, it, onTestFinished, vi } from "vitest";

import { AGENT_HEADER, KEY_HEADER } from "../protocol";
import { driveResumeFlow } from "../server/testing/resume-flow";
import {
  refused,
  startTestServer,
  type TestServer,
  tailory,
  useTemporaryHome,
  works,
} from "../server/testing/server";
import { COMMAND_NAMES, COMMANDS, isServerCommand } from "../shared/commands";
import { build, serverFile, version } from "../shared/runtime";
import { agentName } from "./commands";

// `tailory <command>` against the real HTTP server, in this process. The packed-app checks in
// scripts/ cover what needs a process of its own: starting, replacing and stopping the server.

const folder = mkdtempSync(path.join(tmpdir(), "tailory-files-"));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

/** Runs a command line that must fail, and returns its error. */
const fails = async (args: string[], piped?: Parameters<typeof tailory>[1]) => {
  const { code, out, err } = await tailory(args, piped);
  const { ok, error } = JSON.parse(out);
  expect({ code, ok, err }).toEqual({ code: 1, ok: false, err: "" });
  return error;
};

describe("a running server", () => {
  let server: TestServer;
  let id: string;
  beforeAll(async () => {
    server = await startTestServer();
    id = (await works("application create", { company: "Acme", role: "Engineer" })).id;
  });
  afterAll(() => server.close());

  const send = (command: string, headers: Record<string, string> = {}) =>
    fetch(`${server.url}/cli/${command}`, {
      method: "POST",
      headers: { [KEY_HEADER]: server.key, [AGENT_HEADER]: "Claude Code", ...headers },
      body: "{}",
    });

  // It draws several PDFs, which takes seconds on a busy computer.
  it("drives the whole resume flow", { timeout: 30_000 }, () => driveResumeFlow(server, folder));

  it("refuses a request without the key, with the wrong one, or from a web page", async () => {
    expect((await send("profile/get")).status).toBe(200);
    expect((await send("profile/get", { [KEY_HEADER]: "" })).status).toBe(403);
    expect((await send("profile/get", { [KEY_HEADER]: "nope" })).status).toBe(403);
    expect((await send("profile/get", { origin: "http://evil.example" })).status).toBe(403);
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
    const said = await refused("profile update", { basics: { summary: "x".repeat(4_000) } });
    expect(said).toContain("disk-full: The disk is full");
  });

  it("runs every example as help prints it", { timeout: 30_000 }, async () => {
    const add = [{ section: "work", entry: { name: "Acme", highlights: ["Ran it", "Built it"] } }];
    await works("profile update", { add });
    const { work } = (await works("profile get")).profile;
    const { id: entry, highlights } = work.at(-1);
    for (const name of COMMAND_NAMES.filter(isServerCommand)) {
      const example = COMMANDS[name].example
        .replaceAll("<id>", id)
        .replaceAll("<entry id>", entry)
        .replaceAll("<bullet id>", highlights[0].id)
        .replace(/--output /, `--output ${folder}/`);
      // What a shell makes of it: each argument, then what is piped in.
      const shell = `tailory() { printf '%s\\0' "$@"; printf '\\1'; cat; }; ${example}`;
      const [typed = "", piped] = execFileSync("bash", ["-c", shell], { input: "" })
        .toString()
        .split("\u0001");
      const { code, out } = await tailory(typed.split("\0").slice(0, -1), piped);
      expect(code, `${name}: ${out}`).toBe(0);
      expect(JSON.parse(out).ok).toBe(true);
    }
  });

  it("takes text as it is, from a file or a pipe, whichever way it was saved", async () => {
    const posting =
      "You'll own “checkout”.\n\nWe're 40 people;\r\nit's $5 a \"seat\" \\ month — São Paulo";
    const file = path.join(folder, "posting.txt");
    const read = async () => (await works("application get", { id })).jobDescription;
    const update = ["application", "update", id, "--job-description"];
    for (const saved of [
      Buffer.from(posting),
      Buffer.from(`\ufeff${posting}`),
      Buffer.from(`\ufeff${posting}`, "utf16le"),
    ]) {
      await works("application update", { id, jobDescription: null });
      writeFileSync(file, saved);
      expect((await tailory([...update, `@${file}`])).code).toBe(0);
      expect(await read()).toBe(posting);

      await works("application update", { id, jobDescription: null });
      expect((await tailory([...update, "-"], saved)).code).toBe(0);
      expect(await read()).toBe(posting);
    }
    const input = `\ufeff${JSON.stringify({ basics: { summary: posting } })}`;
    expect((await tailory(["profile", "update", "--input", "-"], input)).code).toBe(0);
    expect((await works("profile get")).profile.basics.summary).toContain("You'll own “checkout”.");

    const pdf = Buffer.from([0x25, 0x50, 0x44, 0x46, 0xff, 0xfe, 0x00]);
    expect(await fails([...update, "-"], pdf)).toMatchObject({ reason: "file" });
  });

  it("says so when text is piped in and nothing reads it", async () => {
    const { updatedAt } = await works("application get", { id });
    const edit = '{"exclude":["contact:email"]}';
    for (const flags of [[], ["--page-target", "1"]]) {
      const { action } = await fails(["application", "tailor", id, ...flags], edit);
      expect(action).toContain("--input -");
    }
    const { action } = await fails(["application", "update", id, "--archived"], "Called back");
    expect(action).toContain("--notes -");
    expect((await works("application get", { id })).updatedAt).toBe(updatedAt);
  });

  it("clears a text only when told to, not because a file or a pipe was empty", async () => {
    await works("application update", { id, notes: "Mine", jobDescription: "Build it." });
    const file = path.join(folder, "empty.txt");
    writeFileSync(file, "\ufeff");
    for (const flag of ["--notes", "--job-description"]) {
      const update = ["application", "update", id, flag];
      for (const error of [
        await fails([...update, "-"]),
        await fails([...update, "-"], " \r\n"),
        await fails([...update, `@${file}`]),
      ]) {
        expect(error.message).toContain(`${flag} got no text`);
        expect(error.action).toContain(`${flag} ""`);
      }
    }
    const kept = await works("application get", { id });
    expect(kept).toMatchObject({ notes: "Mine", jobDescription: "Build it." });
    for (const flag of ["--notes", "--job-description"]) {
      expect((await tailory(["application", "update", id, flag, ""])).code).toBe(0);
    }
    const cleared = await works("application get", { id });
    expect(cleared).not.toHaveProperty("notes");
    expect(cleared).not.toHaveProperty("jobDescription");
  });

  it("isn't held up by a pipe that stays open and empty", async () => {
    const open = new PassThrough();
    const { code } = await tailory(["application", "update", id, "--notes=Hello"], open);
    expect(code).toBe(0);
    // Reading commands leave the pipe alone, so they work in a shell's `while read` loop.
    const loop = new PassThrough();
    loop.write("next id\n");
    expect((await tailory(["application", "get", id], loop)).code).toBe(0);
    expect(String(loop.read())).toBe("next id\n");
  });

  it("writes a file, and never over another one unless told to", async () => {
    const file = path.join(folder, "kept.pdf");
    writeFileSync(file, "mine");
    const args = ["application", "export", id, "--output", file];
    expect(await fails(args)).toMatchObject({ reason: "exists" });
    expect(readFileSync(file, "utf8")).toBe("mine");
    expect((await tailory([...args, "--force"])).code).toBe(0);
    expect(readFileSync(file, "latin1")).toContain("%PDF-");
    expect(
      await fails(["profile", "export", "--output", path.join(folder, "no", "a.pdf")])
    ).toMatchObject({
      reason: "file",
    });
  });

  it("replaces a file whole, where a link leads and with the permissions it had", async () => {
    const into = mkdtempSync(path.join(folder, "replace-"));
    const file = path.join(into, "real.pdf");
    const link = path.join(into, "link.pdf");
    writeFileSync(file, "old");
    symlinkSync(file, link);
    chmodSync(file, 0o660);
    const { mode } = statSync(file);
    const replace = ["profile", "export", "--force", "--output"];
    expect((await tailory([...replace, link])).code).toBe(0);
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
    expect(readFileSync(file, "latin1")).toContain("%PDF-");
    expect(statSync(file).mode).toBe(mode);

    chmodSync(file, 0o440);
    const before = readFileSync(file);
    expect(await fails([...replace, file])).toMatchObject({ reason: "file" });
    expect(readFileSync(file)).toEqual(before);
    expect(readdirSync(into).sort()).toEqual(["link.pdf", "real.pdf"]);

    for (const force of [[], ["--force"]]) {
      const { message, action } = await fails(["profile", "export", "--output", into, ...force]);
      expect(message).toBe(`${into} is a folder, not a file.`);
      expect(action).toContain(`--output "${into}${path.sep}`);
    }
  });

  it("takes a value that looks like an option, and prints help where an option belongs", async () => {
    for (const notes of ["-h", "--help"]) {
      expect((await tailory(["application", "update", id, "--notes", notes])).code).toBe(0);
      expect((await works("application get", { id })).notes).toBe(notes);
    }
    const { out } = await tailory(["application", "update", id, "--notes", "Hi", "-h"]);
    expect(out).toBe((await tailory(["help", "application", "update"])).out);
    expect((await works("application get", { id })).notes).toBe("--help");
  });

  it("names every section an order takes, in the default order", async () => {
    for (const command of ["profile update", "application tailor"]) {
      const { out } = await tailory(["help", ...command.split(" ")]);
      expect(out).toContain(`sectionOrder takes ${RESUME_SECTION_KEYS.join(", ")}.`);
    }
  });

  it("says which Node.js it needs when an older one can't run the server", async () => {
    // There is no built server beside this file, so it fails to load, as on a Node.js without SQLite.
    const run = () => fails(["server", "run"]);
    expect((await run()).action).toContain("server status");
    const versions = Object.getOwnPropertyDescriptor(process, "versions") as PropertyDescriptor;
    onTestFinished(() => void Object.defineProperty(process, "versions", versions));
    Object.defineProperty(process, "versions", {
      ...versions,
      value: { ...process.versions, node: "22.12.0" },
    });
    expect((await run()).action).toContain("Install Node.js 24.19.0 or later");
  });

  it("says what is wrong with how a command was typed, and what to run instead", async () => {
    const wrong: [string[], string, string][] = [
      [["make-coffee"], 'no command "make-coffee"', "`tailory help`"],
      [["application"], "one more word", "`tailory application tailor`"],
      [["application", "show"], 'no command "application show"', "`tailory application get`"],
      [["application", "get"], "needs an application's id", "`tailory application list`"],
      [["application", "get", id, "extra"], 'Unexpected "extra"', "`tailory help application get`"],
      [["application", "list", "--query", "x"], "Unknown option --query", "help application list"],
      [["application", "tailor", id, "--exclude", "x"], '"exclude" in the JSON', "help"],
      [["application", "list", "--search"], "--search needs a value", "help application list"],
      [["application", "update", id, "--notes", "--offer"], "--notes needs a value", "help"],
      [["application", "update", id, "--offer", "--no-offer"], "given twice", "help"],
      [["application", "update", id], "Nothing to change", "help application update"],
      [["application", "create"], "--company is needed", "help application create"],
      [["application", "tailor", id, "--input", "{oops"], "isn't valid JSON", "help"],
      [["application", "tailor", id, "--input", "[]"], "must be a JSON object", "help"],
      [["application", "tailor", id, "--input", '{"pageTarget":1}'], "pageTarget", "--page-target"],
      [["profile", "update", "--input", "@no-such-file"], "there is no such file", "path"],
      [["ui", "--port", "many"], "whole number from 0 to 65535", "PORT"],
    ];
    for (const [args, message, action] of wrong) {
      const error = await fails(args);
      expect(error.message, args.join(" ")).toContain(message);
      expect(error.action, args.join(" ")).toContain(action);
    }
  });

  it("answers for the server itself", async () => {
    const answer = async (...args: string[]) => JSON.parse((await tailory(args)).out);
    expect(await answer("ui", "--print")).toEqual({ ok: true, data: { url: server.url } });
    expect(await answer("server", "status")).toEqual({
      ok: true,
      data: { running: true, url: server.url, version, dataDir: server.dataDir },
    });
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
      JSON.stringify({ pid: process.pid, url, key: "key", build, version })
    );
    writeFileSync(path.join(dataDir, "tailory.db"), "");
    onTestFinished(() => {
      server.close();
      vi.unstubAllEnvs();
      rmSync(home, { recursive: true, force: true });
    });
    return inputs;
  };

  const create = (piped?: PassThrough) =>
    tailory(["application", "create", "--company=A", "--role=B"], piped);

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
    const { code, out } = await create();
    expect(code).toBe(1);
    expect(JSON.parse(out).error).toMatchObject({
      reason: "unconfirmed",
      action: expect.stringContaining("Run `tailory application list`"),
    });
    expect(inputs).toHaveLength(1);
  });

  it("warns about text that is piped in while it works", async () => {
    const pipe = new PassThrough();
    await standIn((server) => {
      server.on("checkContinue", (req, res) => {
        res.writeContinue();
        req.resume().on("end", () => {
          pipe.write("The real posting");
          setImmediate(() => res.end('{"ok":true,"data":{"id":"a","warning":"Not measured."}}'));
        });
      });
    });
    const { code, out } = await create(pipe);
    expect(code).toBe(0);
    expect(JSON.parse(out).data).toEqual({
      id: "a",
      warning: expect.stringMatching(/^Not measured\. Text was piped in .*--job-description -/),
    });
  });

  it("gets the command again when it was stopping the first time", async () => {
    let asked = 0;
    const inputs = await standIn((server, inputs) => {
      server.on("checkContinue", (req, res) => {
        if (++asked < 3) return res.writeHead(503).end();
        res.writeContinue();
        req.on("data", (chunk) => inputs.push(String(chunk)));
        req.on("end", () => res.end('{"ok":true,"data":{"id":"a"}}'));
      });
    });
    expect(await create()).toMatchObject({ code: 0, out: '{"ok":true,"data":{"id":"a"}}' });
    expect(inputs).toHaveLength(1);
  });
});
