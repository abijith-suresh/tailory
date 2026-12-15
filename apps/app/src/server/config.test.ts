import { homedir } from "node:os";
import { describe, expect, it } from "vitest";

import { ConfigError, DEFAULT_PORT, parseCommand, resolveConfig, standardDataDir } from "./config";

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

describe("resolveConfig", () => {
  it("defaults to port 4413 and the standard data dir", () => {
    expect(resolveConfig({})).toEqual({
      port: DEFAULT_PORT,
      dataDir: standardDataDir(process.platform, {}, homedir()),
    });
  });

  it("reads PORT, with the flag over it, and treats a blank one as unset", () => {
    expect(resolveConfig({ PORT: "8080" }).port).toBe(8080);
    expect(resolveConfig({ PORT: "8080" }, { port: "9090" }).port).toBe(9090);
    expect(resolveConfig({ PORT: " " }).port).toBe(DEFAULT_PORT);
  });

  it("refuses a port that isn't one", () => {
    for (const port of ["nope", "-1", "65536", "80.5"]) {
      expect(() => resolveConfig({ PORT: port }), port).toThrow(ConfigError);
    }
  });
});

describe("parseCommand", () => {
  it("runs with the parsed config by default", () => {
    expect(parseCommand(["--port", "4500"], {})).toMatchObject({
      kind: "run",
      config: {
        port: 4500,
        dataDir: standardDataDir(process.platform, {}, homedir()),
      },
    });
  });

  it("accepts short flags", () => {
    expect(parseCommand(["-p", "4501"], {})).toMatchObject({
      config: { port: 4501 },
    });
  });

  it("answers --help and --version before validating settings", () => {
    expect(parseCommand(["--help"], { PORT: "nope" })).toEqual({ kind: "help" });
    expect(parseCommand(["-v"], { PORT: "nope" })).toEqual({ kind: "version" });
  });

  it("rejects unknown flags and positional arguments", () => {
    expect(() => parseCommand(["--open"], {})).toThrow(ConfigError);
    expect(() => parseCommand(["serve"], {})).toThrow(ConfigError);
    expect(() => parseCommand(["ui", "now"], {})).toThrow(ConfigError);
  });

  it("parses ui with --open and --port", () => {
    expect(parseCommand(["ui"], {})).toMatchObject({ kind: "ui", open: false });
    expect(parseCommand(["ui", "--open", "-p", "4502"], {})).toMatchObject({
      kind: "ui",
      open: true,
      config: { port: 4502 },
    });
    expect(parseCommand(["--port", "4503", "ui"], {})).toMatchObject({
      kind: "ui",
      config: { port: 4503 },
    });
  });

  it("hands skill and update their raw remaining arguments", () => {
    expect(parseCommand(["skill", "install"], {})).toEqual({ kind: "skill", args: ["install"] });
    expect(parseCommand(["skill", "status", "--json"], {})).toEqual({
      kind: "skill",
      args: ["status", "--json"],
    });
    expect(parseCommand(["update", "--channel", "dev", "--check"], {})).toEqual({
      kind: "update",
      args: ["--channel", "dev", "--check"],
    });
  });

  it("parses stop, which takes no port or --open", () => {
    expect(parseCommand(["stop"], {})).toMatchObject({ kind: "stop" });
    expect(() => parseCommand(["stop", "--port", "4504"], {})).toThrow(ConfigError);
    expect(() => parseCommand(["stop", "--open"], {})).toThrow(ConfigError);
  });
});
