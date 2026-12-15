import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  bundledSkillDir,
  hostAgentFromEnv,
  installSkill,
  installedSkillDir,
  isInsideAgent,
  maybePromptForSkillInstall,
  nodeCliScript,
  preferencesFile,
  readLastSelectedAgents,
  readSkillPreference,
  removeSkill,
  runSkillCommand,
  runSkillsCli,
  shouldPromptForSkill,
  SKILL_PROMPT,
  SKILL_PROMPT_TIMEOUT_MS,
  SKILLS_CLI_VERSION,
  sanitizeAgents,
  skillAddArgs,
  type SkillLockSnapshot,
  skillLockPath,
  snapshotSkillLock,
  stableStringify,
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

/** A fake bundled skill and a home holding a copy of it in the canonical location. */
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

/** A fake node install: bin/node (symlink to the real node) plus stub npm/npx CLI scripts that log argv as JSON. */
const fakeNodeTree = () => {
  const root = tempDir("tailory-fake-node-");
  const binDir = path.join(root, "bin");
  const cliDir = path.join(root, "lib", "node_modules", "npm", "bin");
  mkdirSync(binDir, { recursive: true });
  mkdirSync(cliDir, { recursive: true });
  const node = path.join(binDir, process.platform === "win32" ? "node.exe" : "node");
  symlinkSync(process.execPath, node);
  const npmLog = path.join(root, "npm-calls.jsonl");
  const npxLog = path.join(root, "npx-calls.jsonl");
  const recorder = (logEnv: string) =>
    `const fs = require("node:fs");\nfs.appendFileSync(process.env.${logEnv}, JSON.stringify(process.argv.slice(2)) + "\\n");\n`;
  writeFileSync(
    path.join(cliDir, "npm-cli.js"),
    `${recorder("FAKE_NPM_LOG")}const a = process.argv.slice(2);\nif (a[0] === "root") console.log(process.env.FAKE_GLOBAL_ROOT);\nelse if (a[0] === "view") console.log(process.env.FAKE_VIEW_VERSION);\n`
  );
  writeFileSync(path.join(cliDir, "npx-cli.js"), recorder("FAKE_NPX_LOG"));
  const env = {
    ...process.env,
    FAKE_NPM_LOG: npmLog,
    FAKE_NPX_LOG: npxLog,
    FAKE_GLOBAL_ROOT: path.join(root, "global", "node_modules"),
    FAKE_VIEW_VERSION: "0.0.0-dev.555",
  };
  const calls = (log: string) =>
    readFileSync(log, "utf8")
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as string[]);
  return { root, node, env, npmCalls: () => calls(npmLog), npxCalls: () => calls(npxLog) };
};

describe("the stored preference", () => {
  it("round-trips through preferences.json in the data folder, agents included", () => {
    const dataDir = tempDir("tailory-prefs-");
    writeSkillPreference(dataDir, {
      choice: "installed",
      version: "0.0.0-dev.1",
      at: "2026-01-01T00:00:00.000Z",
      agents: ["claude-code", "codex"],
    });
    expect(readSkillPreference(dataDir)).toEqual({
      choice: "installed",
      version: "0.0.0-dev.1",
      at: "2026-01-01T00:00:00.000Z",
      agents: ["claude-code", "codex"],
    });
  });

  it("is null when unset or shaped wrong, and drops a malformed agents field", () => {
    const dataDir = tempDir("tailory-prefs-");
    expect(readSkillPreference(dataDir)).toBeNull();
    for (const text of ["{", "[]", '{"skill":{"choice":"maybe"}}', '{"other":1}']) {
      writeFileSync(path.join(dataDir, "preferences.json"), text);
      expect(readSkillPreference(dataDir), text).toBeNull();
    }
    writeFileSync(
      preferencesFile(dataDir),
      '{"skill":{"choice":"installed","version":"1","at":"t","agents":"codex"}}'
    );
    expect(readSkillPreference(dataDir)).toEqual({ choice: "installed", version: "1", at: "t" });
  });
});

describe("the Skills CLI lock", () => {
  it("resolves exactly as skills 1.11.0 does", () => {
    expect(skillLockPath({}, "/home/ada")).toBe("/home/ada/.agents/.skill-lock.json");
    expect(skillLockPath({ XDG_STATE_HOME: "/state" }, "/home/ada")).toBe(
      "/state/skills/.skill-lock.json"
    );
    expect(skillLockPath({ XDG_STATE_HOME: "" }, "/home/ada")).toBe(
      "/home/ada/.agents/.skill-lock.json"
    );
  });

  it("reads lastSelectedAgents from the lock", () => {
    const home = tempDir("tailory-lock-");
    mkdirSync(path.join(home, ".agents"), { recursive: true });
    writeFileSync(
      path.join(home, ".agents", ".skill-lock.json"),
      JSON.stringify({ version: 3, skills: {}, lastSelectedAgents: ["codex", "opencode"] })
    );
    expect(readLastSelectedAgents({}, home)).toEqual(["codex", "opencode"]);
    expect(readLastSelectedAgents({ XDG_STATE_HOME: "/nowhere" }, home)).toEqual([]);
  });

  it("snapshots lock entries canonically (keys sorted recursively)", () => {
    const home = tempDir("tailory-lock-");
    mkdirSync(path.join(home, ".agents"), { recursive: true });
    writeFileSync(
      path.join(home, ".agents", ".skill-lock.json"),
      '{"skills":{"tailory":{"updatedAt":"t1","source":"x","meta":{"b":1,"a":2}}}}'
    );
    expect(snapshotSkillLock({}, home).entry).toBe(
      '{"meta":{"a":2,"b":1},"source":"x","updatedAt":"t1"}'
    );
    expect(stableStringify({ b: [3, { d: 1, c: 2 }], a: 1 })).toBe('{"a":1,"b":[3,{"c":2,"d":1}]}');
    // A "__proto__" key survives (Object.fromEntries, not assignment) and pollutes nothing.
    const hostile = JSON.parse('{"__proto__":{"polluted":true},"a":1}') as Record<string, unknown>;
    expect(stableStringify(hostile)).toBe('{"__proto__":{"polluted":true},"a":1}');
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe("skillStatus", () => {
  it("reports installed, agents, versions, match, and preference", () => {
    const { bundled, home } = fakeSkill();
    const dataDir = tempDir("tailory-status-");
    writeSkillPreference(dataDir, {
      choice: "installed",
      version: "0.0.0-dev.9",
      at: "2026-01-01T00:00:00.000Z",
      agents: ["codex"],
    });
    expect(skillStatus({ dataDir, home, cliVersion: "0.0.0-dev.9", bundledDir: bundled })).toEqual({
      installed: true,
      agents: ["codex"],
      skillVersion: "0.0.0-dev.9",
      cliVersion: "0.0.0-dev.9",
      matchesCli: true,
      preference: "installed",
      preferenceVersion: "0.0.0-dev.9",
      installedAt: "2026-01-01T00:00:00.000Z",
    });
  });

  it("sees a stale canonical copy as not matching, and no copy as not installed", () => {
    const { bundled, home, installed } = fakeSkill();
    const dataDir = tempDir("tailory-status-");
    writeFileSync(path.join(installed, "SKILL.md"), "older\n");
    expect(skillStatus({ dataDir, home, cliVersion: "1.0.0", bundledDir: bundled })).toMatchObject({
      installed: true,
      matchesCli: false,
      preference: null,
      agents: [],
    });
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
  const base = (dir: string) => ["add", dir, "-g", "--skill", "*", "--copy", "--no-telemetry"];

  it("the pinned base args are one set: interactive adds nothing, non-interactive is bounded", () => {
    expect(SKILLS_CLI_VERSION).toBe("1.11.0");
    expect(skillAddArgs("/abs/skill", { interactive: true })).toEqual(base("/abs/skill"));
    // No known agents: the universal target only — never a bare -y, never '*'.
    expect(skillAddArgs("/abs/skill", { interactive: false })).toEqual([
      ...base("/abs/skill"),
      "--agent",
      "universal",
      "-y",
    ]);
    expect(
      skillAddArgs("/abs/skill", { interactive: false, agents: ["claude-code", "codex"] })
    ).toEqual([...base("/abs/skill"), "--agent", "claude-code", "codex", "universal", "-y"]);
    const withAgents = skillAddArgs("/abs/skill", { interactive: false, agents: ["codex"] });
    expect(withAgents.slice(withAgents.indexOf("--agent"))).toEqual([
      "--agent",
      "codex",
      "universal",
      "-y",
    ]);
    for (const args of [
      skillAddArgs("/abs/skill", { interactive: false }),
      skillAddArgs("/abs/skill", { interactive: false, agents: ["codex"] }),
    ]) {
      expect(args.indexOf("-y")).toBeGreaterThan(args.indexOf("--agent"));
      expect(args.slice(args.indexOf("--agent"))).not.toContain("*");
    }
    expect(sanitizeAgents(["Codex", "codex", "bad id", "codex", ""])).toEqual(["codex"]);
    expect(hostAgentFromEnv({ CODEX_THREAD_ID: "t" })).toBe("codex");
    expect(hostAgentFromEnv({ AI_AGENT: "opencode" })).toBe("opencode");
    expect(hostAgentFromEnv({ COPILOT_MODEL: "gpt" })).toBe("github-copilot");
    expect(hostAgentFromEnv({ CLAUDEX: "1" })).toBeUndefined();
    expect(hostAgentFromEnv({ CLAUDE_CODE: "1" })).toBe("claude-code");
  });

  it("clean-HOME non-interactive install is bounded (universal, never bare -y)", async () => {
    const dataDir = tempDir("tailory-install-");
    const run = vi.fn(async () => 0);
    expect(
      await installSkill({
        dataDir,
        cliVersion: "0.0.0-dev.42",
        skillDir: "/opt/tailory/skills/tailory",
        run,
        env: {},
        now: () => new Date("2026-02-02T00:00:00.000Z"),
      })
    ).toBe(true);
    expect(run).toHaveBeenCalledWith([
      ...base("/opt/tailory/skills/tailory"),
      "--agent",
      "universal",
      "-y",
    ]);
    expect(readSkillPreference(dataDir)).toEqual({
      choice: "installed",
      version: "0.0.0-dev.42",
      at: "2026-02-02T00:00:00.000Z",
      agents: ["universal"],
    });

    // Inside a host agent, the fallback is universal plus that host.
    const hosted = tempDir("tailory-install-");
    const hostedRun = vi.fn(async () => 0);
    expect(
      await installSkill({
        dataDir: hosted,
        cliVersion: "1.0.0",
        skillDir: "/s",
        run: hostedRun,
        env: { OPENCODE_CONFIG: "/x" },
      })
    ).toBe(true);
    expect(hostedRun).toHaveBeenCalledWith([
      ...base("/s"),
      "--agent",
      "opencode",
      "universal",
      "-y",
    ]);
  });

  it("non-interactive install reuses the stored agents, never '*'", async () => {
    const dataDir = tempDir("tailory-install-");
    writeSkillPreference(dataDir, {
      choice: "installed",
      version: "0.0.0-dev.1",
      at: "2026-01-01T00:00:00.000Z",
      agents: ["claude-code", "opencode"],
    });
    const run = vi.fn(async () => 0);
    expect(await installSkill({ dataDir, cliVersion: "0.0.0-dev.42", skillDir: "/s", run })).toBe(
      true
    );
    expect(run).toHaveBeenCalledWith([
      ...base("/s"),
      "--agent",
      "claude-code",
      "opencode",
      "universal",
      "-y",
    ]);
    expect(readSkillPreference(dataDir)?.agents).toEqual(["claude-code", "opencode", "universal"]);
  });

  const snapshots = (before: SkillLockSnapshot, after: SkillLockSnapshot) => {
    let calls = 0;
    return () => (calls++ === 0 ? before : after);
  };

  it("interactive install shows the picker (base args only) and stores the picked agents", async () => {
    const dataDir = tempDir("tailory-install-");
    const run = vi.fn(async () => 0);
    expect(
      await installSkill({
        dataDir,
        cliVersion: "1.0.0",
        skillDir: "/s",
        run,
        interactive: true,
        snapshotSkillLock: snapshots(
          { lastSelectedAgents: ["opencode"], entry: null, canonicalExists: false },
          {
            lastSelectedAgents: ["codex", "claude-code", "bad id"],
            entry: '{"updatedAt":"t2"}',
            canonicalExists: true,
          }
        ),
      })
    ).toBe(true);
    expect(run).toHaveBeenCalledWith(base("/s"));
    expect(readSkillPreference(dataDir)?.agents).toEqual(["codex", "claude-code", "universal"]);
  });

  it("a cancelled picker (exit 0, lock entry unchanged) stores nothing and fails", async () => {
    const dataDir = tempDir("tailory-install-");
    const run = vi.fn(async () => 0);
    const same: SkillLockSnapshot = {
      lastSelectedAgents: ["codex"],
      entry: '{"updatedAt":"t1"}',
      canonicalExists: true,
    };
    expect(
      await installSkill({
        dataDir,
        cliVersion: "1.0.0",
        skillDir: "/s",
        run,
        interactive: true,
        snapshotSkillLock: () => same,
      })
    ).toBe(false);
    expect(readSkillPreference(dataDir)).toBeNull();
  });

  it("a picker submit that only re-sorts an old entry's keys is a cancel, not a landing", async () => {
    const dataDir = tempDir("tailory-install-");
    expect(
      await installSkill({
        dataDir,
        cliVersion: "1.0.0",
        skillDir: "/s",
        run: async () => 0,
        interactive: true,
        // Same content, keys re-sorted by Skills 1.10+ on submit; updatedAt unchanged.
        snapshotSkillLock: snapshots(
          {
            lastSelectedAgents: [],
            entry: '{"updatedAt":"t1","source":"x"}',
            canonicalExists: true,
          },
          {
            lastSelectedAgents: [],
            entry: '{"source":"x","updatedAt":"t1"}',
            canonicalExists: true,
          }
        ),
      })
    ).toBe(false);
    expect(readSkillPreference(dataDir)).toBeNull();
  });

  it("an unchanged lastSelectedAgents is not recorded as this install's pick", async () => {
    const dataDir = tempDir("tailory-install-");
    expect(
      await installSkill({
        dataDir,
        cliVersion: "1.0.0",
        skillDir: "/s",
        run: async () => 0,
        interactive: true,
        snapshotSkillLock: snapshots(
          { lastSelectedAgents: ["codex"], entry: '{"updatedAt":"t1"}', canonicalExists: true },
          { lastSelectedAgents: ["codex"], entry: '{"updatedAt":"t2"}', canonicalExists: true }
        ),
      })
    ).toBe(true);
    expect(readSkillPreference(dataDir)?.agents).toEqual([]);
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

  it("a preference write failure after installing returns false, not a stack trace", async () => {
    const fileAsDir = path.join(tempDir("tailory-install-"), "a-file");
    writeFileSync(fileAsDir, "not a directory");
    expect(
      await installSkill({ dataDir: fileAsDir, cliVersion: "1.0.0", run: async () => 0 })
    ).toBe(false);
  });

  it("remove records declined and clears the stored agents", async () => {
    const dataDir = tempDir("tailory-remove-");
    writeSkillPreference(dataDir, {
      choice: "installed",
      version: "1.0.0",
      at: "2026-01-01T00:00:00.000Z",
      agents: ["codex"],
    });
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
    expect(skillRemoveArgs()).toEqual(["remove", "tailory", "-g", "-y", "--no-telemetry"]);
    expect(readSkillPreference(dataDir)).toEqual({
      choice: "declined",
      version: "1.2.3",
      at: "2026-03-03T00:00:00.000Z",
    });
  });
});

describe("spawning tools without a shell", () => {
  it("uses node's own CLI script when the layout exists, .cmd only as a fallback", () => {
    const { node } = fakeNodeTree();
    const invocation = toolInvocation("npx", ["--yes", "skills@1.11.0"], process.platform, node);
    expect(invocation.shell).toBe(false);
    expect(invocation.command).toBe(node);
    expect(invocation.args[0]).toContain("npx-cli.js");
    expect(nodeCliScript("npm", node)).toContain("npm-cli.js");

    const missing = toolInvocation("npm", ["--version"], "win32", "/no/such/node.exe");
    expect(missing).toEqual({ command: "npm.cmd", args: ["--version"], shell: true });
    // The shell fallback refuses whitespace instead of letting cmd.exe split the argument.
    expect(() =>
      toolInvocation(
        "npx",
        ["add", "C:\\Users\\John Doe\\skills\\tailory"],
        "win32",
        "/no/such/node.exe"
      )
    ).toThrow(/whitespace/);
    expect(toolInvocation("npm", ["--version"], "linux", "/no/such/node")).toEqual({
      command: "npm",
      args: ["--version"],
      shell: false,
    });
  });

  it("a skill path with spaces reaches a stubbed npx as one intact argument", async () => {
    const { node, env: processEnv, npxCalls } = fakeNodeTree();
    // No host agent in this environment, so the bounded fallback is universal alone.
    const env: Record<string, string | undefined> = {};
    for (const [key, value] of Object.entries(processEnv)) {
      if (
        !key.startsWith("CLAUDE") &&
        !key.startsWith("CODEX_") &&
        !key.startsWith("OPENCODE") &&
        !key.startsWith("COPILOT_") &&
        key !== "AI_AGENT"
      )
        env[key] = value;
    }
    const dataDir = tempDir("tailory-spaces-");
    const skillDir = path.join(tempDir("tailory-spaces-"), "skill dir with spaces", "tailory");
    mkdirSync(skillDir, { recursive: true });
    writeFileSync(path.join(skillDir, "SKILL.md"), "# fake\n");
    expect(skillDir).toContain(" ");
    expect(
      await installSkill({
        dataDir,
        cliVersion: "0.0.0-dev.7",
        skillDir,
        env,
        run: runSkillsCli(env, node),
      })
    ).toBe(true);
    expect(npxCalls()).toEqual([
      [
        "--yes",
        `skills@${SKILLS_CLI_VERSION}`,
        "add",
        skillDir,
        "-g",
        "--skill",
        "*",
        "--copy",
        "--no-telemetry",
        "--agent",
        "universal",
        "-y",
      ],
    ]);
  });
});

describe("tailory skill", () => {
  it("status --json prints one object with agents", async () => {
    const { bundled, home } = fakeSkill();
    const dataDir = tempDir("tailory-skillcmd-");
    writeSkillPreference(dataDir, {
      choice: "installed",
      version: "0.0.0-dev.3",
      at: "2026-01-01T00:00:00.000Z",
      agents: ["opencode"],
    });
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
      agents: ["opencode"],
      cliVersion: "0.0.0-dev.3",
      matchesCli: true,
      preference: "installed",
    });
  });

  it("install interacts in a terminal and stays non-interactive inside an agent", async () => {
    const { bundled, home } = fakeSkill();
    const dataDir = tempDir("tailory-skillcmd-");
    const run = vi.fn(async () => 0);
    const deps = {
      cliVersion: "1.0.0",
      dataDir,
      home,
      bundledDir: bundled,
      run,
      now: () => new Date("2026-01-01T00:00:00.000Z"),
      snapshotSkillLock: (() => {
        let calls = 0;
        return (): SkillLockSnapshot =>
          calls++ === 0
            ? { lastSelectedAgents: [], entry: null, canonicalExists: false }
            : { lastSelectedAgents: ["codex"], entry: '{"updatedAt":"t2"}', canonicalExists: true };
      })(),
    };
    const terminalRun = capture();
    expect(
      await runSkillCommand(["install"], {
        ...deps,
        io: terminalRun.io,
        env: {},
        stdinIsTTY: true,
        stdoutIsTTY: true,
      })
    ).toBe(0);
    // Base args only: the picker decides.
    expect(run).toHaveBeenLastCalledWith([
      "add",
      bundled,
      "-g",
      "--skill",
      "*",
      "--copy",
      "--no-telemetry",
    ]);
    expect(terminalRun.out.join("\n")).toContain("selected coding agents");

    const agentRun = capture();
    expect(
      await runSkillCommand(["install"], {
        ...deps,
        io: agentRun.io,
        env: { CLAUDECODE: "1" },
        stdinIsTTY: true,
        stdoutIsTTY: true,
      })
    ).toBe(0);
    expect(run).toHaveBeenLastCalledWith([
      "add",
      bundled,
      "-g",
      "--skill",
      "*",
      "--copy",
      "--no-telemetry",
      "--agent",
      "codex",
      "universal",
      "-y",
    ]);
  });

  it("a cancelled picker exits 1, stores nothing, and never claims installed", async () => {
    const { bundled, home } = fakeSkill();
    const dataDir = tempDir("tailory-skillcmd-");
    const { io, out, err } = capture();
    const same: SkillLockSnapshot = {
      lastSelectedAgents: ["codex"],
      entry: '{"updatedAt":"t1"}',
      canonicalExists: true,
    };
    expect(
      await runSkillCommand(["install"], {
        cliVersion: "1.0.0",
        dataDir,
        home,
        bundledDir: bundled,
        run: async () => 0,
        snapshotSkillLock: () => same,
        env: {},
        stdinIsTTY: true,
        stdoutIsTTY: true,
        io,
      })
    ).toBe(1);
    expect(out.join("\n")).not.toContain("installed for");
    expect(err.join("\n")).toContain("tailory skill install failed");
    expect(readSkillPreference(dataDir)).toBeNull();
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
    stderrIsTTY: true,
    hasStoredPreference: false,
  };

  it("prompts only for an interactive first run", () => {
    expect(shouldPromptForSkill(base)).toBe(true);
    expect(shouldPromptForSkill({ ...base, hasStoredPreference: true })).toBe(false);
    expect(shouldPromptForSkill({ ...base, stdinIsTTY: false })).toBe(false);
    expect(shouldPromptForSkill({ ...base, stdoutIsTTY: false })).toBe(false);
    // The question is written to stderr, so a non-TTY stderr also gates it off.
    expect(shouldPromptForSkill({ ...base, stderrIsTTY: false })).toBe(false);
    expect(shouldPromptForSkill({ ...base, env: { CI: "true" } })).toBe(false);
    for (const value of ["1", "true", "yes", "TRUE", " Yes "]) {
      expect(
        shouldPromptForSkill({ ...base, env: { TAILORY_NO_SKILL_PROMPT: value } }),
        value
      ).toBe(false);
    }
    expect(shouldPromptForSkill({ ...base, env: { TAILORY_NO_SKILL_PROMPT: "0" } })).toBe(true);
    expect(shouldPromptForSkill({ ...base, env: { TAILORY_BACKGROUND: "1" } })).toBe(false);
  });

  it("never prompts inside a coding agent, even on a TTY", () => {
    for (const env of [
      { CLAUDECODE: "1" },
      { CLAUDE_CODE: "1" },
      { CLAUDE_CODE_ENTRYPOINT: "cli" },
      { CODEX_THREAD_ID: "t" },
      { CODEX_SANDBOX: "seatbelt" },
      { OPENCODE: "1" },
      { OPENCODE_CONFIG: "/x" },
      { GEMINI_CLI: "1" },
      { CURSOR_AGENT: "1" },
      { AIDER_MODEL: "gpt" },
      { AI_AGENT: "opencode" },
      { COPILOT_MODEL: "gpt-5" },
      { COPILOT_ALLOW_ALL: "true" },
      { CURSOR_TRACE_ID: "t" },
      { CURSOR_EXTENSION_HOST_ROLE: "agent-exec" },
      { ANTIGRAVITY_AGENT: "1" },
      { AUGMENT_AGENT: "1" },
      { REPL_ID: "r" },
    ]) {
      expect(shouldPromptForSkill({ ...base, env }), Object.keys(env)[0]).toBe(false);
      expect(isInsideAgent(env)).toBe(true);
    }
    expect(isInsideAgent({})).toBe(false);
    expect(isInsideAgent({ AIDER: "" })).toBe(false);
    expect(isInsideAgent({ CURSOR_EXTENSION_HOST_ROLE: "other" })).toBe(false);
  });

  it("never prompts for machine output, its own commands, or after stop", () => {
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
      ["stop"],
    ]) {
      expect(shouldPromptForSkill({ ...base, argv }), argv.join(" ")).toBe(false);
    }
    expect(shouldPromptForSkill({ ...base, argv: ["get-profile"] })).toBe(true);
    expect(shouldPromptForSkill({ ...base, argv: ["ui"] })).toBe(true);
  });
});

describe("maybePromptForSkillInstall", () => {
  const setup = (answer: string | null, installOk = true) => {
    const asked: [string, number][] = [];
    const errs: string[] = [];
    const decline = vi.fn();
    const install = vi.fn(async () => installOk);
    const run = () =>
      maybePromptForSkillInstall({
        argv: ["ui"],
        env: {},
        stdinIsTTY: true,
        stdoutIsTTY: true,
        stderrIsTTY: true,
        hasStoredPreference: false,
        ask: async (question, timeoutMs) => {
          asked.push([question, timeoutMs]);
          return answer;
        },
        install,
        decline,
        err: (line) => errs.push(line),
      });
    return { run, asked, errs, decline, install };
  };

  it("asks the exact question once with a 60s timeout, and installs on Enter/y/yes", async () => {
    expect(SKILL_PROMPT_TIMEOUT_MS).toBe(60_000);
    for (const answer of ["y", "Y", "yes", ""]) {
      const { run, asked, install } = setup(answer);
      await run();
      expect(asked).toEqual([[`${SKILL_PROMPT} `, 60_000]]);
      expect(SKILL_PROMPT).toBe(
        "Install the tailory agent skill so your coding agents know how to use tailory? You'll choose which agents next. [Y/n]"
      );
      expect(install).toHaveBeenCalledTimes(1);
    }
  });

  it("records the decline on an explicit no", async () => {
    const { run, decline, install } = setup("n");
    await run();
    expect(decline).toHaveBeenCalledTimes(1);
    expect(install).not.toHaveBeenCalled();
  });

  it("EOF/Ctrl-D and timeout (null) store nothing and install nothing", async () => {
    const { run, decline, install, errs } = setup(null);
    await run();
    expect(decline).not.toHaveBeenCalled();
    expect(install).not.toHaveBeenCalled();
    expect(errs).toEqual([]);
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
      argv: ["stop"],
      env: {},
      stdinIsTTY: true,
      stdoutIsTTY: true,
      stderrIsTTY: true,
      hasStoredPreference: false,
      ask,
      install: async () => true,
      decline: () => {},
      err: () => {},
    });
    expect(ask).not.toHaveBeenCalled();
  });
});
