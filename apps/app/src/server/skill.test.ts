import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  bundledSkillDir,
  installSkill,
  installedSkillDir,
  maybePromptForSkillInstall,
  preferencesFile,
  readSkillPreference,
  removeSkill,
  runSkillCommand,
  shouldPromptForSkill,
  SKILL_PROMPT,
  SKILLS_CLI_VERSION,
  skillAddArgs,
  skillMatchesBundled,
  skillRemoveArgs,
  skillStatus,
  toolInvocation,
  writeSkillPreference,
} from "./skill";

const homes: string[] = [];
afterEach(() => {
  for (const dir of homes.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const tempDir = (prefix: string) => {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  homes.push(dir);
  return dir;
};

/** A fake bundled skill and a home holding an hours-old copy of it. */
const fakeSkill = (installedText = "# Tailory\n") => {
  const bundled = tempDir("tailory-skill-bundled-");
  mkdirSync(path.join(bundled, "references"));
  writeFileSync(path.join(bundled, "SKILL.md"), installedText);
  writeFileSync(path.join(bundled, "references", "commands.md"), "commands\n");
  const home = tempDir("tailory-skill-home-");
  const installed = path.join(home, ".agents", "skills", "tailory");
  mkdirSync(path.join(installed, "references"), { recursive: true });
  writeFileSync(path.join(installed, "SKILL.md"), installedText);
  writeFileSync(path.join(installed, "references", "commands.md"), "commands\n");
  return { bundled, home, installed };
};

const capture = () => {
  const out: string[] = [];
  const err: string[] = [];
  return {
    io: { out: (line: string) => out.push(line), err: (line: string) => err.push(line) },
    out,
    err,
  };
};

describe("the stored preference", () => {
  it("round-trips through preferences.json in the data folder", () => {
    const dataDir = tempDir("tailory-prefs-");
    writeSkillPreference(dataDir, {
      choice: "installed",
      version: "0.0.0-dev.1",
      at: "2026-01-01T00:00:00.000Z",
    });
    expect(readSkillPreference(dataDir)).toEqual({
      choice: "installed",
      version: "0.0.0-dev.1",
      at: "2026-01-01T00:00:00.000Z",
    });
    expect(JSON.parse(readFileSync(preferencesFile(dataDir), "utf8"))).toEqual({
      skill: { choice: "installed", version: "0.0.0-dev.1", at: "2026-01-01T00:00:00.000Z" },
    });
  });

  it("is null when unset or shaped wrong", () => {
    const dataDir = tempDir("tailory-prefs-");
    expect(readSkillPreference(dataDir)).toBeNull();
    for (const text of ["{", "[]", '{"skill":{"choice":"maybe"}}', '{"other":1}']) {
      writeFileSync(path.join(dataDir, "preferences.json"), text);
      expect(readSkillPreference(dataDir), text).toBeNull();
    }
  });
});

describe("skillStatus", () => {
  it("reports installed, versions, match, and preference", () => {
    const { bundled, home } = fakeSkill();
    const dataDir = tempDir("tailory-status-");
    writeSkillPreference(dataDir, {
      choice: "installed",
      version: "0.0.0-dev.9",
      at: "2026-01-01T00:00:00.000Z",
    });
    expect(skillStatus({ dataDir, home, cliVersion: "0.0.0-dev.9", bundledDir: bundled })).toEqual({
      installed: true,
      skillVersion: "0.0.0-dev.9",
      cliVersion: "0.0.0-dev.9",
      matchesCli: true,
      preference: "installed",
      preferenceVersion: "0.0.0-dev.9",
      installedAt: "2026-01-01T00:00:00.000Z",
    });
  });

  it("sees a stale copy as not matching, and no copy as not installed", () => {
    const { bundled, home, installed } = fakeSkill();
    const dataDir = tempDir("tailory-status-");
    writeFileSync(path.join(installed, "SKILL.md"), "older\n");
    const stale = skillStatus({ dataDir, home, cliVersion: "1.0.0", bundledDir: bundled });
    expect(stale).toMatchObject({ installed: true, matchesCli: false, preference: null });
    rmSync(installed, { recursive: true, force: true });
    expect(skillStatus({ dataDir, home, cliVersion: "1.0.0", bundledDir: bundled })).toMatchObject({
      installed: false,
      matchesCli: false,
    });
    expect(skillMatchesBundled(installed, bundled)).toBe(false);
  });

  it("ships the bundled skill inside the package", () => {
    expect(readFileSync(path.join(bundledSkillDir(), "SKILL.md"), "utf8")).toContain(
      "name: tailory"
    );
    expect(installedSkillDir("/home/ada")).toBe("/home/ada/.agents/skills/tailory");
  });
});

describe("install and remove", () => {
  it("installs with the pinned Skills CLI and records the version", async () => {
    const dataDir = tempDir("tailory-install-");
    const run = vi.fn(async () => 0);
    const skillDir = "/opt/tailory/skills/tailory";
    expect(
      await installSkill({
        dataDir,
        cliVersion: "0.0.0-dev.42",
        skillDir,
        run,
        now: () => new Date("2026-02-02T00:00:00.000Z"),
      })
    ).toBe(true);
    expect(run).toHaveBeenCalledWith([
      "--yes",
      `skills@${SKILLS_CLI_VERSION}`,
      "add",
      skillDir,
      "-g",
      "--agent",
      "*",
      "--skill",
      "*",
      "-y",
      "--copy",
    ]);
    expect(SKILLS_CLI_VERSION).toBe("1.11.0");
    expect(readSkillPreference(dataDir)).toEqual({
      choice: "installed",
      version: "0.0.0-dev.42",
      at: "2026-02-02T00:00:00.000Z",
    });
  });

  it("stores nothing when the install fails or npx is missing", async () => {
    const dataDir = tempDir("tailory-install-");
    expect(await installSkill({ dataDir, cliVersion: "1.0.0", run: async () => 1 })).toBe(false);
    expect(
      await installSkill({
        dataDir,
        cliVersion: "1.0.0",
        run: async () => {
          throw new Error("spawn npx ENOENT");
        },
      })
    ).toBe(false);
    expect(readSkillPreference(dataDir)).toBeNull();
  });

  it("remove records declined", async () => {
    const dataDir = tempDir("tailory-remove-");
    const run = vi.fn(async () => 0);
    expect(
      await removeSkill({
        dataDir,
        cliVersion: "1.2.3",
        run,
        now: () => new Date("2026-03-03T00:00:00.000Z"),
      })
    ).toBe(true);
    expect(run).toHaveBeenCalledWith(skillRemoveArgs());
    expect(skillRemoveArgs()).toEqual([
      "--yes",
      `skills@${SKILLS_CLI_VERSION}`,
      "remove",
      "tailory",
      "-g",
      "-y",
    ]);
    expect(readSkillPreference(dataDir)).toEqual({
      choice: "declined",
      version: "1.2.3",
      at: "2026-03-03T00:00:00.000Z",
    });
  });

  it("runs tools through .cmd shims on Windows and directly elsewhere", () => {
    expect(toolInvocation("npx", ["--yes"], "win32")).toEqual({
      command: "npx.cmd",
      args: ["--yes"],
      shell: true,
    });
    expect(toolInvocation("npm", ["--version"], "linux")).toEqual({
      command: "npm",
      args: ["--version"],
      shell: false,
    });
    expect(skillAddArgs("/abs/skill")[3]).toBe("/abs/skill");
  });
});

describe("tailory skill", () => {
  it("status --json prints one object", async () => {
    const { bundled, home } = fakeSkill();
    const dataDir = tempDir("tailory-skillcmd-");
    const { io, out } = capture();
    const code = await runSkillCommand(["status", "--json"], {
      cliVersion: "0.0.0-dev.3",
      dataDir,
      home,
      bundledDir: bundled,
      io,
    });
    expect(code).toBe(0);
    expect(JSON.parse(out.join("\n"))).toMatchObject({
      installed: true,
      cliVersion: "0.0.0-dev.3",
      matchesCli: true,
      preference: null,
    });
  });

  it("install and remove drive the Skills CLI and say so", async () => {
    const { bundled, home } = fakeSkill();
    const dataDir = tempDir("tailory-skillcmd-");
    const run = vi.fn(async () => 0);
    const first = capture();
    expect(
      await runSkillCommand(["install"], {
        cliVersion: "1.0.0",
        dataDir,
        home,
        bundledDir: bundled,
        run,
        io: first.io,
      })
    ).toBe(0);
    expect(first.out.join("\n")).toContain("installed");
    const second = capture();
    expect(
      await runSkillCommand(["remove"], {
        cliVersion: "1.0.0",
        dataDir,
        home,
        bundledDir: bundled,
        run,
        io: second.io,
      })
    ).toBe(0);
    expect(readSkillPreference(dataDir)?.choice).toBe("declined");
  });

  it("a failed explicit install exits 1 and stores nothing", async () => {
    const { bundled, home } = fakeSkill();
    const dataDir = tempDir("tailory-skillcmd-");
    const { io, err } = capture();
    expect(
      await runSkillCommand(["install"], {
        cliVersion: "1.0.0",
        dataDir,
        home,
        bundledDir: bundled,
        run: async () => 3,
        io,
      })
    ).toBe(1);
    expect(err.join("\n")).toContain("tailory skill install");
    expect(readSkillPreference(dataDir)).toBeNull();
  });

  it("refuses unknown subcommands and stray flags with usage exit 2", async () => {
    const { io, err } = capture();
    const deps = { cliVersion: "1.0.0", dataDir: "/nowhere", home: "/nowhere", io };
    expect(await runSkillCommand(["frobnicate"], deps)).toBe(2);
    expect(err.join("\n")).toContain("Unknown skill command frobnicate");
    expect(await runSkillCommand(["status", "--party"], deps)).toBe(2);
    expect(await runSkillCommand([], deps)).toBe(0);
  });
});

describe("the first-run prompt gate", () => {
  const base = {
    argv: ["ui"],
    env: {},
    stdinIsTTY: true,
    stdoutIsTTY: true,
    hasStoredPreference: false,
  };

  it("prompts only for an interactive first run", () => {
    expect(shouldPromptForSkill(base)).toBe(true);
    expect(shouldPromptForSkill({ ...base, hasStoredPreference: true })).toBe(false);
    expect(shouldPromptForSkill({ ...base, stdinIsTTY: false })).toBe(false);
    expect(shouldPromptForSkill({ ...base, stdoutIsTTY: false })).toBe(false);
    expect(shouldPromptForSkill({ ...base, env: { CI: "true" } })).toBe(false);
    expect(shouldPromptForSkill({ ...base, env: { TAILORY_NO_SKILL_PROMPT: "1" } })).toBe(false);
    expect(shouldPromptForSkill({ ...base, env: { TAILORY_NO_SKILL_PROMPT: "0" } })).toBe(true);
    expect(shouldPromptForSkill({ ...base, env: { TAILORY_BACKGROUND: "1" } })).toBe(false);
  });

  it("never prompts for machine output or its own commands", () => {
    for (const argv of [
      ["get-profile", "--json"],
      ["--help"],
      ["-h"],
      ["--version"],
      ["-v"],
      ["skill", "status"],
      ["update"],
      ["help"],
      ["help", "get-profile"],
    ]) {
      expect(shouldPromptForSkill({ ...base, argv }), argv.join(" ")).toBe(false);
    }
    expect(shouldPromptForSkill({ ...base, argv: ["get-profile"] })).toBe(true);
    expect(shouldPromptForSkill({ ...base, argv: ["stop"] })).toBe(true);
  });
});

describe("maybePromptForSkillInstall", () => {
  const setup = (answer: string, installOk = true) => {
    const asked: string[] = [];
    const errs: string[] = [];
    const decline = vi.fn();
    const install = vi.fn(async () => installOk);
    const run = () =>
      maybePromptForSkillInstall({
        argv: ["ui"],
        env: {},
        stdinIsTTY: true,
        stdoutIsTTY: true,
        hasStoredPreference: false,
        ask: async (question) => {
          asked.push(question);
          return answer;
        },
        install,
        decline,
        err: (line) => errs.push(line),
      });
    return { run, asked, errs, decline, install };
  };

  it("asks the exact question once, and installs on yes or empty", async () => {
    for (const answer of ["y", "Y", "yes", ""]) {
      const { run, asked, install } = setup(answer);
      await run();
      expect(asked).toEqual([`${SKILL_PROMPT} `]);
      expect(SKILL_PROMPT).toBe(
        "Install the tailory agent skill so coding agents (Claude Code, Codex, OpenCode, Copilot…) know how to use tailory? [Y/n]"
      );
      expect(install).toHaveBeenCalledTimes(1);
    }
  });

  it("records the decline on no, and never asks again in that run", async () => {
    const { run, decline, install } = setup("n");
    await run();
    await run();
    expect(decline).toHaveBeenCalledTimes(2);
    expect(install).not.toHaveBeenCalled();
  });

  it("a failed install prints one hint line, stores nothing, and does not throw", async () => {
    const { run, errs, decline } = setup("y", false);
    await expect(run()).resolves.toBeUndefined();
    expect(errs).toEqual(["Run tailory skill install later to add the agent skill."]);
    expect(decline).not.toHaveBeenCalled();
  });

  it("stays silent when gated off", async () => {
    const ask = vi.fn(async () => "y");
    await maybePromptForSkillInstall({
      argv: ["update"],
      env: {},
      stdinIsTTY: true,
      stdoutIsTTY: true,
      hasStoredPreference: false,
      ask,
      install: async () => true,
      decline: () => {},
      err: () => {},
    });
    expect(ask).not.toHaveBeenCalled();
  });
});

describe("stubbed npx on PATH", () => {
  it("installSkill drives a fake npx executable with the pinned arguments", async () => {
    const dataDir = tempDir("tailory-fake-npx-");
    const binDir = tempDir("tailory-fake-bin-");
    const calls = path.join(binDir, "calls.txt");
    const skillDir = tempDir("tailory-fake-skill-");
    writeFileSync(path.join(skillDir, "SKILL.md"), "# fake\n");
    if (process.platform === "win32") {
      writeFileSync(path.join(binDir, "npx.cmd"), `@echo off\r\necho %* >> "${calls}"\r\n`, "utf8");
    } else {
      const npx = path.join(binDir, "npx");
      writeFileSync(npx, `#!/bin/sh\necho "$@" >> "${calls}"\n`);
      chmodSync(npx, 0o755);
    }
    const previousPath = process.env.PATH;
    const previousNoProxy = process.env.NO_COLOR;
    void previousNoProxy;
    process.env.PATH = `${binDir}${path.delimiter}${previousPath ?? ""}`;
    try {
      const { runSkillsCli } = await import("./skill");
      const env = { ...process.env };
      const ok = await installSkill({
        dataDir,
        cliVersion: "0.0.0-dev.7",
        skillDir,
        run: runSkillsCli(env),
      });
      expect(ok).toBe(true);
      const seen = readFileSync(calls, "utf8");
      expect(seen).toContain(`skills@${SKILLS_CLI_VERSION} add ${skillDir} -g`);
      expect(seen).toContain("-y");
      expect(readSkillPreference(dataDir)?.choice).toBe("installed");
    } finally {
      process.env.PATH = previousPath;
    }
  });
});
