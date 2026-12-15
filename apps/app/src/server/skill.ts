import { spawn } from "node:child_process";
import {
  type Dirent,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { standardDataDir } from "./config";

// `tailory skill install|remove|status` and the one-time first-run offer.
//
// The skill ships inside the installed package (skills/tailory), so the copy installed is always
// the one matching this CLI version — never a URL. Installing goes through the Vercel Skills CLI
// at one pinned version. The user's choice is recorded in preferences.json in the data folder
// (this repo's per-user folder), so `tailory update` can refresh the skill afterwards and the
// first-run offer never repeats.

/** The exact `skills` CLI version used to install and remove the skill. Keep in step across repos. */
export const SKILLS_CLI_VERSION = "1.11.0";

export const SKILL_NAME = "tailory";

/** The exact first-run question. */
export const SKILL_PROMPT =
  "Install the tailory agent skill so coding agents (Claude Code, Codex, OpenCode, Copilot…) know how to use tailory? [Y/n]";

export type SkillChoice = "installed" | "declined";
export type SkillPreference = { choice: SkillChoice; version: string; at: string };

type Env = Record<string, string | undefined>;
type Io = { out: (line: string) => void; err: (line: string) => void };

/** preferences.json in the data folder: the only per-user config Tailory keeps. */
export const preferencesFile = (dataDir: string) => path.join(dataDir, "preferences.json");

/** The bundled skill inside the installed package (dist/server is two folders below its root). */
export const bundledSkillDir = () =>
  fileURLToPath(new URL("../../skills/tailory", import.meta.url));

/** The universal Agent Skills location the Skills CLI installs global skills into. */
export const installedSkillDir = (home: string) => path.join(home, ".agents", "skills", SKILL_NAME);

/** The stored skill preference, or null when unset, unreadable, or shaped wrong. */
export const readSkillPreference = (dataDir: string): SkillPreference | null => {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(preferencesFile(dataDir), "utf8"));
  } catch {
    return null;
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const skill = (raw as { skill?: unknown }).skill;
  if (typeof skill !== "object" || skill === null || Array.isArray(skill)) return null;
  const { choice, version, at } = skill as Partial<SkillPreference>;
  if (choice !== "installed" && choice !== "declined") return null;
  if (typeof version !== "string" || typeof at !== "string") return null;
  return { choice, version, at };
};

/** Records the skill preference, keeping any other preferences in the file. */
export const writeSkillPreference = (
  dataDir: string,
  preference: SkillPreference
): SkillPreference => {
  mkdirSync(dataDir, { recursive: true });
  const file = preferencesFile(dataDir);
  let existing: Record<string, unknown> = {};
  try {
    const raw: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (typeof raw === "object" && raw !== null && !Array.isArray(raw))
      existing = raw as Record<string, unknown>;
  } catch {}
  writeFileSync(file, `${JSON.stringify({ ...existing, skill: preference }, null, 2)}\n`, {
    mode: 0o600,
  });
  return preference;
};

const filesUnder = (dir: string, base = dir): string[] => {
  let entries: Dirent[];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries.flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isSymbolicLink())
      return statSync(full).isDirectory() ? [] : [path.relative(base, full)];
    return entry.isDirectory() ? filesUnder(full, base) : [path.relative(base, full)];
  });
};

/** True when the installed skill files are byte-identical to the bundled ones. */
export const skillMatchesBundled = (installedDir: string, bundledDir: string): boolean => {
  const installed = filesUnder(installedDir);
  if (installed.length === 0 || installed.join("\n") !== filesUnder(bundledDir).join("\n"))
    return false;
  return installed.every((file) => {
    try {
      return readFileSync(path.join(installedDir, file)).equals(
        readFileSync(path.join(bundledDir, file))
      );
    } catch {
      return false;
    }
  });
};

export type SkillStatus = {
  installed: boolean;
  skillVersion: string | null;
  cliVersion: string;
  matchesCli: boolean;
  preference: SkillChoice | null;
  preferenceVersion: string | null;
  installedAt: string | null;
};

export const skillStatus = (options: {
  dataDir: string;
  home: string;
  cliVersion: string;
  bundledDir?: string;
}): SkillStatus => {
  const preference = readSkillPreference(options.dataDir);
  const dir = installedSkillDir(options.home);
  const installed = existsSync(path.join(dir, "SKILL.md"));
  return {
    installed,
    skillVersion: preference?.choice === "installed" ? preference.version : null,
    cliVersion: options.cliVersion,
    matchesCli: installed
      ? skillMatchesBundled(dir, options.bundledDir ?? bundledSkillDir())
      : false,
    preference: preference?.choice ?? null,
    preferenceVersion: preference?.version ?? null,
    installedAt: preference?.choice === "installed" ? preference.at : null,
  };
};

/**
 * How to run a tool: on Windows npm/npx are `.cmd` shims that only a shell can run (Node refuses
 * to spawn `.cmd` files directly), so those go through the shell; elsewhere spawn directly.
 */
export const toolInvocation = (
  tool: "npm" | "npx",
  args: string[],
  platform: NodeJS.Platform = process.platform
): { command: string; args: string[]; shell: boolean } =>
  platform === "win32"
    ? { command: `${tool}.cmd`, args, shell: true }
    : { command: tool, args, shell: false };

export const skillAddArgs = (skillDir: string) => [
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
];

export const skillRemoveArgs = () => [
  "--yes",
  `skills@${SKILLS_CLI_VERSION}`,
  "remove",
  SKILL_NAME,
  "-g",
  "-y",
];

type Runner = (args: string[]) => Promise<number>;

/** Runs the Skills CLI with inherited stdio (its progress belongs on the terminal). */
export const runSkillsCli =
  (env: Env = process.env): Runner =>
  (args) =>
    new Promise((resolve, reject) => {
      const { command, args: argv, shell } = toolInvocation("npx", args);
      const child = spawn(command, argv, { shell, env, stdio: "inherit" });
      child.once("error", reject);
      child.once("exit", (code) => resolve(code ?? 1));
    });

/** Installs the bundled skill and records the choice. Resolves false when the install failed. */
export const installSkill = async (options: {
  dataDir: string;
  cliVersion: string;
  skillDir?: string;
  run?: Runner;
  now?: () => Date;
}): Promise<boolean> => {
  const run = options.run ?? runSkillsCli();
  let code: number;
  try {
    code = await run(skillAddArgs(options.skillDir ?? bundledSkillDir()));
  } catch {
    return false;
  }
  if (code !== 0) return false;
  writeSkillPreference(options.dataDir, {
    choice: "installed",
    version: options.cliVersion,
    at: (options.now?.() ?? new Date()).toISOString(),
  });
  return true;
};

/** Removes the skill and records the decline. Resolves false when the removal failed. */
export const removeSkill = async (options: {
  dataDir: string;
  cliVersion: string;
  run?: Runner;
  now?: () => Date;
}): Promise<boolean> => {
  const run = options.run ?? runSkillsCli();
  let code: number;
  try {
    code = await run(skillRemoveArgs());
  } catch {
    return false;
  }
  if (code !== 0) return false;
  writeSkillPreference(options.dataDir, {
    choice: "declined",
    version: options.cliVersion,
    at: (options.now?.() ?? new Date()).toISOString(),
  });
  return true;
};

export const SKILL_USAGE = `Usage: tailory skill install
       tailory skill remove
       tailory skill status [--json]

Installs, removes, or reports the bundled tailory agent skill
(skills/tailory in this package) for coding agents on this computer.`;

/** Whether the one-time skill offer should be made after a command. */
export const shouldPromptForSkill = (options: {
  argv: string[];
  env: Env;
  stdinIsTTY: boolean;
  stdoutIsTTY: boolean;
  hasStoredPreference: boolean;
}): boolean => {
  const { argv, env } = options;
  if (options.hasStoredPreference) return false;
  if (!options.stdinIsTTY || !options.stdoutIsTTY) return false;
  if (env.CI) return false;
  if (env.TAILORY_NO_SKILL_PROMPT === "1") return false;
  if (env.TAILORY_BACKGROUND === "1") return false;
  const flags = new Set(argv);
  if (flags.has("--json") || flags.has("--help") || flags.has("-h")) return false;
  if (flags.has("--version") || flags.has("-v")) return false;
  const [first] = argv;
  if (first === "skill" || first === "update" || first === "help") return false;
  return true;
};

const accepted = (answer: string) => {
  const text = answer.trim().toLowerCase();
  return text === "" || text === "y" || text === "yes";
};

/**
 * Asks once, at the end of a command, whether to install the skill. Yes installs, anything else
 * records the decline; a failed install prints a hint, stores nothing, and never throws, so the
 * command's own exit code stands.
 */
export const maybePromptForSkillInstall = async (options: {
  argv: string[];
  env: Env;
  stdinIsTTY: boolean;
  stdoutIsTTY: boolean;
  hasStoredPreference: boolean;
  ask: (question: string) => Promise<string>;
  install: () => Promise<boolean>;
  decline: () => void;
  err: (line: string) => void;
}): Promise<void> => {
  try {
    if (!shouldPromptForSkill(options)) return;
    const answer = await options.ask(`${SKILL_PROMPT} `);
    if (!accepted(answer)) {
      options.decline();
      return;
    }
    if (!(await options.install())) {
      options.err("Run tailory skill install later to add the agent skill.");
    }
  } catch {
    // The offer must never break the command it follows.
  }
};

export type SkillCommandDeps = {
  cliVersion: string;
  dataDir: string;
  home: string;
  bundledDir?: string;
  run?: Runner;
  io: Io;
  now?: () => Date;
};

/** `tailory skill install|remove|status`. Resolves with the exit code. */
export const runSkillCommand = async (argv: string[], deps: SkillCommandDeps): Promise<number> => {
  const [subcommand, ...rest] = argv;
  const usageError = (line: string): number => {
    deps.io.err(line);
    deps.io.err("Run tailory skill --help for the options.");
    return 2;
  };
  if (subcommand === undefined || subcommand === "-h" || subcommand === "--help") {
    if (rest.length > 0) return usageError(`Unexpected argument ${rest[0]}`);
    deps.io.out(SKILL_USAGE);
    return 0;
  }
  if (subcommand === "status") {
    if (rest.some((arg) => arg !== "--json")) {
      return usageError(`Unknown option ${rest.find((arg) => arg !== "--json")}`);
    }
    const status = skillStatus({
      dataDir: deps.dataDir,
      home: deps.home,
      cliVersion: deps.cliVersion,
      bundledDir: deps.bundledDir,
    });
    if (rest.includes("--json")) {
      deps.io.out(JSON.stringify(status));
      return 0;
    }
    deps.io.out(
      status.installed
        ? `Agent skill: installed (recorded CLI ${status.skillVersion ?? "unknown"}, this CLI ${status.cliVersion}, ${status.matchesCli ? "matches this CLI" : "differs from this CLI"}).`
        : "Agent skill: not installed."
    );
    deps.io.out(
      `Preference: ${status.preference ?? "none"}${status.preferenceVersion ? ` (CLI ${status.preferenceVersion})` : ""}.`
    );
    return 0;
  }
  if (subcommand === "install" || subcommand === "remove") {
    if (rest.length > 0) return usageError(`Unexpected argument ${rest[0]}`);
    const done =
      subcommand === "install"
        ? await installSkill({
            dataDir: deps.dataDir,
            cliVersion: deps.cliVersion,
            skillDir: deps.bundledDir,
            run: deps.run,
            now: deps.now,
          })
        : await removeSkill({
            dataDir: deps.dataDir,
            cliVersion: deps.cliVersion,
            run: deps.run,
            now: deps.now,
          });
    if (!done) {
      deps.io.err(
        `tailory skill ${subcommand} failed. Run tailory skill ${subcommand} when npx is available.`
      );
      return 1;
    }
    deps.io.out(
      subcommand === "install"
        ? "Tailory agent skill installed. Coding agents on this computer will find it in ~/.agents/skills/tailory."
        : "Tailory agent skill removed."
    );
    return 0;
  }
  return usageError(`Unknown skill command ${subcommand}`);
};

/** The data folder for `tailory skill`: the standard one, whatever PORT says. */
export const skillDataDir = (env: Env = process.env) =>
  standardDataDir(process.platform, env, homedir());
