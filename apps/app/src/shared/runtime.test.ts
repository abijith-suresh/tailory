import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";

import { DEFAULT_PORT } from "../protocol";

import { dataIn } from "../testing/data-home";
import { Problem, readServer, resolveConfig, serverFile, standardDataDir } from "./runtime";

describe("standardDataDir", () => {
  it("uses XDG_DATA_HOME/tailory on Linux and other Unix when set to an absolute path", () => {
    expect(standardDataDir("linux", { XDG_DATA_HOME: "/var/lib/xdg" }, "/home/ada")).toBe(
      "/var/lib/xdg/tailory"
    );
    expect(standardDataDir("freebsd", { XDG_DATA_HOME: "/opt/xdg/" }, "/home/ada")).toBe(
      "/opt/xdg/tailory"
    );
  });

  it("falls back to ~/.local/share/tailory on Linux and other Unix when XDG_DATA_HOME is unset or relative", () => {
    expect(standardDataDir("linux", {}, "/home/ada")).toBe("/home/ada/.local/share/tailory");
    expect(standardDataDir("linux", { XDG_DATA_HOME: "" }, "/home/ada")).toBe(
      "/home/ada/.local/share/tailory"
    );
    expect(standardDataDir("linux", { XDG_DATA_HOME: "relative/dir" }, "/home/ada")).toBe(
      "/home/ada/.local/share/tailory"
    );
    expect(standardDataDir("freebsd", {}, "/home/ada")).toBe("/home/ada/.local/share/tailory");
  });

  it("uses ~/Library/Application Support/Tailory on macOS", () => {
    expect(standardDataDir("darwin", {}, "/Users/ada")).toBe(
      "/Users/ada/Library/Application Support/Tailory"
    );
    expect(standardDataDir("darwin", { XDG_DATA_HOME: "/ignored" }, "/Users/ada")).toBe(
      "/Users/ada/Library/Application Support/Tailory"
    );
  });

  it("uses %LOCALAPPDATA%\\Tailory on Windows, falling back to ~/AppData/Local/Tailory", () => {
    expect(
      standardDataDir("win32", { LOCALAPPDATA: "C:\\Users\\ada\\AppData\\Local" }, "C:\\Users\\ada")
    ).toBe("C:\\Users\\ada\\AppData\\Local\\Tailory");
    expect(standardDataDir("win32", {}, "C:\\Users\\ada")).toBe(
      "C:\\Users\\ada\\AppData\\Local\\Tailory"
    );
    expect(standardDataDir("win32", { LOCALAPPDATA: "   " }, "C:\\Users\\ada")).toBe(
      "C:\\Users\\ada\\AppData\\Local\\Tailory"
    );
  });
});

describe("dataIn", () => {
  it("keeps tests and development out of the person's data on every system", () => {
    for (const [platform, home] of [
      ["linux", "/tmp/own"],
      ["darwin", "/tmp/own"],
      ["win32", "C:\\Temp\\own"],
    ] as const) {
      const env = dataIn(home);
      expect(standardDataDir(platform, env, env.HOME).startsWith(home), platform).toBe(true);
      expect(standardDataDir(platform, {}, "/home/ada").startsWith(home), platform).toBe(false);
    }
  });
});

describe("resolveConfig", () => {
  it("defaults to port 4413 and the standard data dir", () => {
    expect(resolveConfig({})).toEqual({
      port: DEFAULT_PORT,
      portAsked: false,
      dataDir: standardDataDir(process.platform, {}, homedir()),
    });
  });

  it("reads PORT, with the flag over it, and treats a blank one as unset", () => {
    expect(resolveConfig({ PORT: "8080" })).toMatchObject({ port: 8080, portAsked: true });
    expect(resolveConfig({ PORT: "8080" }, { port: "9090" }).port).toBe(9090);
    expect(resolveConfig({ PORT: " " })).toMatchObject({ port: DEFAULT_PORT, portAsked: false });
  });

  it("refuses a port that isn't one", () => {
    for (const port of ["nope", "-1", "65536", "80.5"]) {
      expect(() => resolveConfig({ PORT: port }), port).toThrow(Problem);
    }
  });
});

describe("readServer", () => {
  it("trusts only a running process at this computer's own address", () => {
    const dataDir = mkdtempSync(path.join(tmpdir(), "tailory-runtime-"));
    onTestFinished(() => rmSync(dataDir, { recursive: true, force: true }));
    const good = { pid: process.pid, url: "http://127.0.0.1:4413", key: "key", build: "build" };
    const read = (text: string) => {
      writeFileSync(serverFile(dataDir), text);
      return readServer(dataDir);
    };
    expect(readServer(dataDir)).toBeNull();
    expect(read(JSON.stringify(good))).toEqual(good);
    for (const url of [
      "http://evil.example:4413",
      "http://127.0.0.1:4413@evil.example",
      "http://127.0.0.1:4413/elsewhere",
    ]) {
      expect(read(JSON.stringify({ ...good, url })), url).toBeNull();
    }
    const gone = spawnSync(process.execPath, ["-v"]).pid;
    expect(read(JSON.stringify({ ...good, pid: gone }))).toBeNull();
    expect(read('{"pid"')).toBeNull();
  });
});
