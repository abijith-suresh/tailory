import { spawn } from "node:child_process";
import {
  type Dirent,
  existsSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { prepareDataDir, standardDataDir, version } from "../shared/runtime";

// `tailory skill install|remove|status` and the one-time first-run offer.
//
// The skill ships inside the installed package (skills/tailory), so the copy installed is always
// the one matching this CLI version — never a URL. Installing goes through the Vercel Skills CLI
// at one pinned version, and the Skills CLI's own agent picker chooses the agents in an
// interactive terminal; non-interactively we reuse the agents stored from that choice. The user's
// choice is recorded in preferences.json in the data folder (this repo's per-user folder), so
// `tailory update` can refresh the skill afterwards and the first-run offer never repeats.

/** The exact `skills` CLI version used to install and remove the skill. Keep in step across repos. */
export const SKILLS_CLI_VERSION = "1.11.0";

export const SKILL_NAME = "tailory";

/** The exact first-run question. */
export const SKILL_PROMPT =
  "Install the tailory agent skill so your coding agents know how to use tailory? You'll choose which agents next. [Y/n]";

/** How long the first-run question waits before it counts as no answer. */
export const SKILL_PROMPT_TIMEOUT_MS = 60_000;

/** Per-call timeout for the Skills CLI, killed SIGTERM then SIGKILL. */
export const SKILLS_CLI_TIMEOUT_MS = 300_000;

/** Grace between SIGTERM and SIGKILL when a spawned command times out. */
export const KILL_GRACE_MS = 5_000;

/**
 * Spawns a command with a hard per-call timeout: SIGTERM at `timeoutMs`, SIGKILL after the grace.
 * Modes: `inherit` (the child's stdio is ours), `drain` (stdin ignored, stdout discarded, stderr
 * inherited — a child that must never be interactive), and `capture` (stdout collected). Resolves
 * with code -1 when the timeout kill fired; rejects only when the spawn itself fails.
 */
export const spawnTimed = (options: {
  command: string;
  args: string[];
  shell?: boolean;
  env?: Env;
  mode: "inherit" | "drain" | "capture";
  timeoutMs: number;
  killGraceMs?: number;
}): Promise<{ code: number; stdout: string }> =>
  new Promise((resolve, reject) => {
    const child = spawn(options.command, options.args, {
      shell: options.shell ?? false,
      env: options.env,
      windowsHide: true,
      stdio:
        options.mode === "inherit"
          ? "inherit"
          : options.mode === "drain"
            ? ["ignore", "pipe", "inherit"]
            : ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let timedOut = false;
    let settled = false;
    let grace: ReturnType<typeof setTimeout> | undefined;
    const finish = (value: { code: number; stdout: string }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (grace) clearTimeout(grace);
      resolve(value);
    };
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
      grace = setTimeout(() => child.kill("SIGKILL"), options.killGraceMs ?? KILL_GRACE_MS);
      grace.unref?.();
    }, options.timeoutMs);
    timer.unref?.();
    child.stdout?.on("data", (chunk: Buffer) => {
      if (options.mode === "capture") stdout += chunk.toString("utf8");
    });
    child.stderr?.on("data", () => {});
    child.once("error", (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (grace) clearTimeout(grace);
      reject(error);
    });
    child.once("exit", (code) => finish({ code: timedOut ? -1 : (code ?? 1), stdout }));
  });

export type SkillChoice = "installed" | "declined";
export type SkillPreference = {
  choice: SkillChoice;
  version: string;
  at: string;
  /** Agent ids the user picked in the Skills CLI picker, for non-interactive reinstalls. */
  agents?: string[];
};

type Env = Record<string, string | undefined>;
type Io = { out: (line: string) => void; err: (line: string) => void };

/** preferences.json in the data folder: the only per-user config Tailory keeps. */
export const preferencesFile = (dataDir: string) => path.join(dataDir, "preferences.json");

/** The bundled skill inside the installed package, beside dist/cli.js's folder. */
export const bundledSkillDir = () => fileURLToPath(new URL("../skills/tailory", import.meta.url));

/** The canonical Agent Skills location; agents that read it find the skill there. */
export const installedSkillDir = (home: string) => path.join(home, ".agents", "skills", SKILL_NAME);

/**
 * The Skills CLI's global lock path, resolved exactly as skills 1.11.0 does (its
 * `getSkillLockPath`): `$XDG_STATE_HOME/skills/.skill-lock.json` when XDG_STATE_HOME is set,
 * otherwise `~/.agents/.skill-lock.json`.
 */
export const skillLockPath = (env: Env = process.env, home: string = homedir()): string => {
  const xdgStateHome = env.XDG_STATE_HOME;
  if (xdgStateHome) return path.join(xdgStateHome, "skills", ".skill-lock.json");
  return path.join(home, ".agents", ".skill-lock.json");
};

/** The agents the user last picked in the Skills CLI picker, from its global lock. */
export const readLastSelectedAgents = (
  env: Env = process.env,
  home: string = homedir()
): string[] => {
  try {
    const raw: unknown = JSON.parse(readFileSync(skillLockPath(env, home), "utf8"));
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return [];
    const agents = (raw as { lastSelectedAgents?: unknown }).lastSelectedAgents;
    return Array.isArray(agents) && agents.every((agent) => typeof agent === "string")
      ? [...agents]
      : [];
  } catch {
    return [];
  }
};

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
  const { choice, version, at, agents } = skill as Partial<SkillPreference>;
  if (choice !== "installed" && choice !== "declined") return null;
  if (typeof version !== "string" || typeof at !== "string") return null;
  const validAgents =
    Array.isArray(agents) && agents.every((agent) => typeof agent === "string")
      ? agents
      : undefined;
  return { choice, version, at, ...(validAgents ? { agents: [...validAgents] } : {}) };
};

/** Records the skill preference, keeping any other preferences in the file. */
export const writeSkillPreference = (
  dataDir: string,
  preference: SkillPreference
): SkillPreference => {
  prepareDataDir(dataDir);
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
  return entries
    .flatMap((entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isSymbolicLink())
        return statSync(full).isDirectory() ? [] : [path.relative(base, full)];
      return entry.isDirectory() ? filesUnder(full, base) : [path.relative(base, full)];
    })
    .sort();
};

/** True when the canonical installed copy is byte-identical to the bundled skill (sorted lists). */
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
  agents: string[];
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
  const canonical = existsSync(path.join(dir, "SKILL.md"));
  const recorded = preference?.choice === "installed";
  return {
    // Installed for the picked agents (recorded), or present in the canonical location. The
    // canonical match below says whether that copy is the one this CLI bundles.
    installed: canonical || recorded,
    agents: preference?.agents ?? [],
    skillVersion: recorded ? preference.version : null,
    cliVersion: options.cliVersion,
    matchesCli: canonical
      ? skillMatchesBundled(dir, options.bundledDir ?? bundledSkillDir())
      : false,
    preference: preference?.choice ?? null,
    preferenceVersion: preference?.version ?? null,
    installedAt: recorded ? preference.at : null,
  };
};

/**
 * The `npm-cli.js`/`npx-cli.js` shipped next to a node binary, when that layout exists. Spawning
 * `process.execPath` with the script needs no shell at all, so arguments (including paths with
 * spaces) can never be reinterpreted by a shell. Both platform layouts are probed.
 */
export const nodeCliScript = (tool: "npm" | "npx", execPath: string): string | undefined => {
  const dir = path.dirname(execPath);
  const candidates = [
    path.join(dir, "node_modules", "npm", "bin", `${tool}-cli.js`),
    path.join(dir, "..", "lib", "node_modules", "npm", "bin", `${tool}-cli.js`),
  ];
  return candidates.find((candidate) => existsSync(candidate));
};

/**
 * How to run npm/npx: through node's own CLI script with no shell whenever it exists. The
 * `.cmd` shim through a shell is only a fallback for an unexpected node layout, and it refuses
 * any argument containing whitespace — a shell would split it — with a clear error instead.
 */
export const toolInvocation = (
  tool: "npm" | "npx",
  args: string[],
  platform: NodeJS.Platform = process.platform,
  execPath: string = process.execPath
): { command: string; args: string[]; shell: boolean } => {
  const script = nodeCliScript(tool, execPath);
  if (script) return { command: execPath, args: [script, ...args], shell: false };
  if (platform === "win32") {
    const spaced = args.find((arg) => /\s/.test(arg));
    if (spaced !== undefined) {
      throw new Error(
        `Refusing to run ${tool}.cmd through a shell with whitespace in its argument ${JSON.stringify(spaced)}; no node npm-cli.js was found next to ${execPath}.`
      );
    }
    return { command: `${tool}.cmd`, args, shell: true };
  }
  return { command: tool, args, shell: false };
};

/**
 * A snapshot of the Skills CLI global lock around an interactive install: the picked agents and
 * this product's lock entry (its JSON, including `updatedAt`). A cancelled picker exits 0 having
 * installed nothing, so the entry changing is the proof an install landed.
 */
export type SkillLockSnapshot = {
  lastSelectedAgents: string[];
  entry: string | null;
  canonicalExists: boolean;
};

/**
 * JSON with object keys sorted recursively (mirroring the Skills CLI's `stringifyLock`): lock
 * entries written by older Skills versions, or re-sorted by newer ones on picker submit, must
 * compare by content, never by key order.
 */
export const stableStringify = (value: unknown): string =>
  // Upstream's replacer verbatim: `Object.fromEntries` (not assignment onto `{}`) keeps a
  // `"__proto__"` key instead of silently dropping it, and keys sort with `localeCompare`.
  JSON.stringify(value, (_key, x: unknown) =>
    x && typeof x === "object" && !Array.isArray(x)
      ? Object.fromEntries(
          Object.entries(x as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b))
        )
      : x
  ) ?? "null";

/** A lock entry in canonical form, for before/after comparison. */
const canonicalEntry = (entry: string | null): string | null => {
  if (entry === null) return null;
  try {
    return stableStringify(JSON.parse(entry) as unknown);
  } catch {
    return entry;
  }
};

export const snapshotSkillLock = (
  env: Env = process.env,
  home: string = homedir()
): SkillLockSnapshot => {
  let entry: string | null = null;
  try {
    const raw: unknown = JSON.parse(readFileSync(skillLockPath(env, home), "utf8"));
    if (typeof raw === "object" && raw !== null && !Array.isArray(raw)) {
      const skills = (raw as { skills?: unknown }).skills;
      if (typeof skills === "object" && skills !== null && !Array.isArray(skills)) {
        const found = (skills as Record<string, unknown>)[SKILL_NAME];
        entry = found === undefined ? null : stableStringify(found);
      }
    }
  } catch {}
  return {
    lastSelectedAgents: readLastSelectedAgents(env, home),
    entry,
    canonicalExists: existsSync(path.join(installedSkillDir(home), "SKILL.md")),
  };
};

const AGENT_ID_RE = /^[a-z0-9][a-z0-9-]*$/;

/** Agent ids worth storing or replaying: well-formed, deduplicated, order preserved. */
export const sanitizeAgents = (agents: readonly string[]): string[] => [
  ...new Set(agents.filter((agent) => AGENT_ID_RE.test(agent))),
];

/** The universal target id in skills@1.11.0 (`universal`, writing the canonical `.agents/skills`). */
export const UNIVERSAL_AGENT = "universal";

/**
 * Explicit agents plus the universal target, so the canonical copy always exists (status
 * byte-compares it) even for a pick like `["claude-code"]`.
 */
export const withUniversal = (agents: readonly string[]): string[] => {
  const clean = sanitizeAgents(agents);
  return clean.includes(UNIVERSAL_AGENT) ? clean : [...clean, UNIVERSAL_AGENT];
};

/** The host agent this process runs inside, mapped from its environment, when detectable. */
export const hostAgentFromEnv = (env: Env): string | undefined => {
  if (
    env.CLAUDECODE?.trim() ||
    env.CLAUDE_CODE?.trim() ||
    Object.keys(env).some((key) => key.startsWith("CLAUDE_CODE_"))
  )
    return "claude-code";
  if (Object.keys(env).some((key) => key.startsWith("CODEX_"))) return "codex";
  if (
    env.AI_AGENT?.trim() === "opencode" ||
    Object.keys(env).some((key) => key.startsWith("OPENCODE"))
  )
    return "opencode";
  if (Object.keys(env).some((key) => key.startsWith("COPILOT_"))) return "github-copilot";
  return undefined;
};

export type SkillAddMode = { interactive: true } | { interactive: false; agents?: string[] };

/**
 * The one base argument set for `skills add` (after `npx --yes skills@<pinned>`):
 * `add <abs bundled dir> -g --skill '*' --copy --no-telemetry`. Interactive runs add nothing, so
 * the Skills CLI shows its agent picker. Non-interactive runs are always bounded — never a bare
 * `-y` (which installs to every agent) and never `--agent '*'`: the given agents plus the
 * universal target, or just `universal` when none are known.
 */
export const skillAddArgs = (skillDir: string, mode: SkillAddMode): string[] => {
  const base = ["add", skillDir, "-g", "--skill", "*", "--copy", "--no-telemetry"];
  if (mode.interactive) return base;
  return [...base, "--agent", ...withUniversal(mode.agents ?? []), "-y"];
};

export const skillRemoveArgs = () => ["remove", SKILL_NAME, "-g", "-y", "--no-telemetry"];

type Runner = (args: string[]) => Promise<number>;

/** Runs the Skills CLI with inherited stdio (its picker and progress belong on the terminal), timed at 300s. */
export const runSkillsCli =
  (env: Env = process.env, execPath: string = process.execPath): Runner =>
  async (args) => {
    const {
      command,
      args: argv,
      shell,
    } = toolInvocation(
      "npx",
      ["--yes", `skills@${SKILLS_CLI_VERSION}`, ...args],
      process.platform,
      execPath
    );
    const { code } = await spawnTimed({
      command,
      args: argv,
      shell,
      env,
      mode: "inherit",
      timeoutMs: SKILLS_CLI_TIMEOUT_MS,
    });
    return code;
  };

/**
 * Installs the bundled skill for the picked agents and records the choice. Interactive installs
 * snapshot the Skills CLI lock first: a cancelled picker exits 0 having installed nothing, so
 * success requires this product's lock entry to be new or changed, and only a `lastSelectedAgents`
 * that changed during the run is stored (otherwise `[]` — a stale field is not this install's
 * pick). Non-interactive installs reuse the stored agents, or a bounded fallback (universal plus
 * the host agent mapped from the environment) — never a bare `-y`. Resolves false, storing
 * nothing, when the install did not land or the preference write fails.
 */
export const installSkill = async (options: {
  dataDir: string;
  cliVersion: string;
  skillDir?: string;
  run?: Runner;
  now?: () => Date;
  interactive?: boolean;
  snapshotSkillLock?: () => SkillLockSnapshot;
  env?: Env;
  home?: string;
}): Promise<boolean> => {
  const env = options.env ?? process.env;
  const home = options.home ?? homedir();
  const snapshot = options.snapshotSkillLock ?? (() => snapshotSkillLock(env, home));
  const stored = readSkillPreference(options.dataDir);
  const storedAgents = stored?.choice === "installed" ? sanitizeAgents(stored.agents ?? []) : [];
  const host = hostAgentFromEnv(env);
  const fallbackAgents = host ? [host] : [];
  const mode: SkillAddMode = options.interactive
    ? { interactive: true }
    : { interactive: false, agents: storedAgents.length > 0 ? storedAgents : fallbackAgents };
  const run = options.run ?? runSkillsCli(env);
  const before = options.interactive ? snapshot() : undefined;
  let code: number;
  try {
    code = await run(skillAddArgs(options.skillDir ?? bundledSkillDir(), mode));
  } catch {
    return false;
  }
  if (code !== 0) return false;
  let agents: string[];
  if (options.interactive && before) {
    const after = snapshot();
    // Canonicalized: a picker submit that only re-sorts an old entry's keys (updatedAt
    // unchanged) is a cancel, not a landing.
    const landed =
      (after.entry !== null && canonicalEntry(after.entry) !== canonicalEntry(before.entry)) ||
      (!before.canonicalExists && after.canonicalExists);
    if (!landed) return false;
    const changed =
      JSON.stringify(sanitizeAgents(after.lastSelectedAgents)) !==
      JSON.stringify(sanitizeAgents(before.lastSelectedAgents));
    agents = changed ? withUniversal(after.lastSelectedAgents) : [];
  } else {
    agents = withUniversal(mode.interactive ? [] : (mode.agents ?? []));
  }
  try {
    writeSkillPreference(options.dataDir, {
      choice: "installed",
      version: options.cliVersion,
      at: (options.now?.() ?? new Date()).toISOString(),
      agents,
    });
  } catch {
    return false;
  }
  return true;
};

/** Removes the skill, records the decline, and clears the stored agents. */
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
  try {
    writeSkillPreference(options.dataDir, {
      choice: "declined",
      version: options.cliVersion,
      at: (options.now?.() ?? new Date()).toISOString(),
    });
  } catch {
    return false;
  }
  return true;
};

export const SKILL_USAGE = `Usage: tailory skill install
       tailory skill remove
       tailory skill status [--json]

Installs, removes, or reports the bundled tailory agent skill
(skills/tailory in this package). In a terminal, install lets you pick
which coding agents get it; elsewhere your stored choice is reused.`;

/**
 * Whether this process runs inside a coding agent that allocated the terminal. Aligned with the
 * Skills CLI's detect-agent environment: CLAUDECODE/CLAUDE_CODE*, CODEX_*, OPENCODE*, AI_AGENT,
 * COPILOT_*, GEMINI_CLI, CURSOR_AGENT/CURSOR_TRACE_ID/CURSOR_EXTENSION_HOST_ROLE=agent-exec,
 * AIDER*, ANTIGRAVITY_AGENT, AUGMENT_AGENT, REPL_ID.
 */
export const isInsideAgent = (env: Env): boolean => {
  const named = [
    "CLAUDECODE",
    "CLAUDE_CODE",
    "AI_AGENT",
    "GEMINI_CLI",
    "CURSOR_AGENT",
    "CURSOR_TRACE_ID",
    "ANTIGRAVITY_AGENT",
    "AUGMENT_AGENT",
    "REPL_ID",
  ];
  if (named.some((key) => env[key]?.trim())) return true;
  if (env.CURSOR_EXTENSION_HOST_ROLE?.trim() === "agent-exec") return true;
  return Object.keys(env).some(
    (key) =>
      env[key]?.trim() &&
      (key.startsWith("CLAUDE_CODE_") ||
        key.startsWith("CODEX_") ||
        key.startsWith("OPENCODE") ||
        key.startsWith("COPILOT_") ||
        key.startsWith("AIDER"))
  );
};

const optOut = (env: Env): boolean => {
  const value = env.TAILORY_NO_SKILL_PROMPT?.trim().toLowerCase();
  return value === "1" || value === "true" || value === "yes";
};

/** Whether the one-time skill offer should be made after a command. The question goes to stderr, so stderr must be a TTY too. */
export const shouldPromptForSkill = (options: {
  argv: string[];
  env: Env;
  stdinIsTTY: boolean;
  stdoutIsTTY: boolean;
  stderrIsTTY: boolean;
  hasStoredPreference: boolean;
}): boolean => {
  const { argv, env } = options;
  if (options.hasStoredPreference) return false;
  if (!options.stdinIsTTY || !options.stdoutIsTTY || !options.stderrIsTTY) return false;
  if (env.CI) return false;
  if (optOut(env)) return false;
  if (env.TAILORY_BACKGROUND === "1") return false;
  if (isInsideAgent(env)) return false;
  const flags = new Set(argv);
  if (flags.has("--json") || flags.has("--help") || flags.has("-h")) return false;
  if (flags.has("--version") || flags.has("-v")) return false;
  const [first] = argv;
  if (first === "skill" || first === "update" || first === "help" || first === "stop") return false;
  return true;
};

const accepted = (answer: string) => {
  const text = answer.trim().toLowerCase();
  return text === "" || text === "y" || text === "yes";
};

/**
 * Asks once, at the end of a command, whether to install the skill. Only an explicit Enter, `y`,
 * or `yes` installs; anything else typed records the decline. EOF/Ctrl-D and the timeout come
 * back as null — no answer: nothing is installed and nothing is stored. A failed install prints
 * a hint and stores nothing. This never throws, so the command's own exit code stands.
 */
export const maybePromptForSkillInstall = async (options: {
  argv: string[];
  env: Env;
  stdinIsTTY: boolean;
  stdoutIsTTY: boolean;
  stderrIsTTY: boolean;
  hasStoredPreference: boolean;
  /** Resolves with the typed answer, or null on EOF/timeout (no answer). */
  ask: (question: string, timeoutMs: number) => Promise<string | null>;
  install: () => Promise<boolean>;
  decline: () => void;
  err: (line: string) => void;
  timeoutMs?: number;
}): Promise<void> => {
  try {
    if (!shouldPromptForSkill(options)) return;
    const answer = await options.ask(
      `${SKILL_PROMPT} `,
      options.timeoutMs ?? SKILL_PROMPT_TIMEOUT_MS
    );
    if (answer === null) return;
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

/**
 * The one-time offer to install the agent skill, after a successful command finishes. Never
 * prompts scripts, agents in a PTY, or after `stop`/a failed command. EOF and the 60-second
 * timeout resolve to null — no answer, so nothing is installed or stored; only an explicit
 * Enter, `y`, or `yes` (the readline question callback) counts as yes.
 */
export const offerSkillInstall = async (argv: string[], env: Env, io: Io) => {
  const dataDir = standardDataDir(process.platform, env, homedir());
  await maybePromptForSkillInstall({
    argv,
    env,
    stdinIsTTY: process.stdin.isTTY ?? false,
    stdoutIsTTY: process.stdout.isTTY ?? false,
    // The question is written to stderr, keeping stdout for the command's own output.
    stderrIsTTY: process.stderr.isTTY ?? false,
    hasStoredPreference: readSkillPreference(dataDir) !== null,
    ask: (question, timeoutMs) =>
      new Promise<string | null>((resolve) => {
        const { createInterface } = process.getBuiltinModule("node:readline/promises");
        const rl = createInterface({ input: process.stdin, output: process.stderr });
        let settled = false;
        const done = (answer: string | null) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          rl.close();
          resolve(answer);
        };
        const timer = setTimeout(() => done(null), timeoutMs);
        // Only the question promise resolving (Enter/`y`/`yes` typed) is an answer. EOF/Ctrl-D
        // closes the interface without resolving it, and the timeout closes it ourselves: both
        // count as no answer (null), never as "".
        rl.question(question).then(
          (answer) => done(answer),
          () => done(null)
        );
        rl.on("close", () => done(null));
      }),
    install: () => installSkill({ dataDir, cliVersion: version, interactive: true }),
    decline: () =>
      writeSkillPreference(dataDir, {
        choice: "declined",
        version: version,
        at: new Date().toISOString(),
      }),
    err: io.err,
  });
};

export type SkillCommandDeps = {
  cliVersion: string;
  dataDir: string;
  home: string;
  env?: Env;
  stdinIsTTY?: boolean;
  stdoutIsTTY?: boolean;
  bundledDir?: string;
  run?: Runner;
  io: Io;
  now?: () => Date;
  snapshotSkillLock?: () => SkillLockSnapshot;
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
        ? `Agent skill: installed for ${status.agents.length > 0 ? status.agents.join(", ") : "the selected agents"} (recorded CLI ${status.skillVersion ?? "unknown"}, this CLI ${status.cliVersion}, canonical copy ${status.matchesCli ? "matches this CLI" : "differs from this CLI"}).`
        : "Agent skill: not installed."
    );
    deps.io.out(
      `Preference: ${status.preference ?? "none"}${status.preferenceVersion ? ` (CLI ${status.preferenceVersion})` : ""}.`
    );
    return 0;
  }
  if (subcommand === "install" || subcommand === "remove") {
    if (rest.length > 0) return usageError(`Unexpected argument ${rest[0]}`);
    // A terminal human gets the Skills CLI picker; a pipe, or an agent's shell, never blocks.
    const interactive =
      (deps.stdinIsTTY ?? false) && (deps.stdoutIsTTY ?? false) && !isInsideAgent(deps.env ?? {});
    const done =
      subcommand === "install"
        ? await installSkill({
            dataDir: deps.dataDir,
            cliVersion: deps.cliVersion,
            skillDir: deps.bundledDir,
            run: deps.run,
            now: deps.now,
            interactive,
            snapshotSkillLock: deps.snapshotSkillLock,
            env: deps.env,
            home: deps.home,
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
        ? "Tailory agent skill installed for your selected coding agents."
        : "Tailory agent skill removed."
    );
    return 0;
  }
  return usageError(`Unknown skill command ${subcommand}`);
};
