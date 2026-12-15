import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { runningServer } from "./agent-cli";
import { type Config, DEFAULT_PORT, standardDataDir } from "./config";
import { lockFile } from "./db";
import { lockHolder } from "./lock";
import { readSkillPreference, spawnTimed, toolInvocation } from "./skill";
import { launchBackground, runStop } from "./ui";

// `tailory update [--channel dev|stable] [--check] [--json]`.
//
// Only a global npm install can update itself: the running package must sit under
// `npm root -g`. npx, a local checkout, or another package manager's global install is refused
// with the exact install command (never sudo). A running background Tailory is stopped through
// the same graceful path as `tailory stop` first, so saves and exports under way finish.

export const PACKAGE_NAME = "tailory";

/** Per-call spawn timeouts (SIGTERM, then SIGKILL after a grace): lookup, install, verify. */
export const NPM_VIEW_TIMEOUT_MS = 120_000;
export const NPM_INSTALL_TIMEOUT_MS = 600_000;
export const VERIFY_TIMEOUT_MS = 60_000;

export type Channel = "dev" | "stable";
export type UpdateCode =
  | "no-stable-release"
  | "downgrade"
  | "unsupported-install"
  | "install-failed"
  | "verify-failed"
  | "npm-error"
  | "stop-failed"
  | "foreground-running"
  | "usage";

export type InstallMethod = "global-npm" | "unsupported";

export type UpdateResult = {
  ok: boolean;
  channel: Channel;
  from: string;
  to: string | null;
  updated: boolean;
  skillRefreshed: boolean;
  code?: UpdateCode;
  /** `--check` only: whether the looked-up target differs from the installed version. */
  updateAvailable?: boolean;
  /** `--check` only: how this copy was installed. */
  installMethod?: InstallMethod;
  /** `--check` only: why an actual update would be refused, when it would be. */
  note?: string;
};

type Env = Record<string, string | undefined>;
type Io = { out: (line: string) => void; err: (line: string) => void };

export const npmInvocation = (
  args: string[],
  platform: NodeJS.Platform = process.platform,
  execPath: string = process.execPath
): { command: string; args: string[]; shell: boolean } =>
  toolInvocation("npm", args, platform, execPath);

/** Strict semver: a version taken from `npm view` must match before it is ever used. */
export const SEMVER_RE =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/;

export const isValidVersion = (version: string): boolean => SEMVER_RE.test(version);

/** The channel a version belongs to: dev builds carry `-dev.` in their prerelease. */
export const inferChannel = (version: string): Channel =>
  version.includes("-dev.") ? "dev" : "stable";

export const channelTag = (channel: Channel): string => (channel === "dev" ? "dev" : "latest");

/** A `0.0.0` or `0.0.0-…` placeholder is a build stamp, not a release. */
export const isPlaceholderVersion = (version: string) =>
  version === "0.0.0" || version.startsWith("0.0.0-");

const parseVersion = (version: string): { core: number[]; pre: string[] } => {
  const [core, ...rest] = version.split("-");
  return {
    core: (core ?? "").split(".").map((part) => Number(part) || 0),
    pre: rest.join("-").split(".").filter(Boolean),
  };
};

/** Semver order without a dependency: numeric core, release after prerelease, then identifiers. */
export const compareVersions = (a: string, b: string): number => {
  const left = parseVersion(a);
  const right = parseVersion(b);
  for (let index = 0; index < Math.max(left.core.length, right.core.length); index++) {
    const diff = (left.core[index] ?? 0) - (right.core[index] ?? 0);
    if (diff !== 0) return diff;
  }
  if (left.pre.length === 0 && right.pre.length === 0) return 0;
  if (left.pre.length === 0) return 1;
  if (right.pre.length === 0) return -1;
  for (let index = 0; index < Math.max(left.pre.length, right.pre.length); index++) {
    const x = left.pre[index];
    const y = right.pre[index];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    if (x === y) continue;
    const numeric = /^\d+$/.test(x) && /^\d+$/.test(y);
    if (numeric) return Number(x) - Number(y);
    return /^\d+$/.test(x) ? -1 : /^\d+$/.test(y) ? 1 : x < y ? -1 : 1;
  }
  return 0;
};

/**
 * Why changing `from` to `to` on `channel` is refused, or null when it may proceed. A stable
 * target that is still a placeholder is never a release (`no-stable-release`); an older target
 * is a `downgrade`, allowed only when the channel was named on the command line.
 */
export const updateRefusal = (options: {
  from: string;
  to: string;
  channel: Channel;
  explicitChannel: boolean;
}): { code: "no-stable-release" | "downgrade"; message: string } | null => {
  const { from, to, channel } = options;
  if ((channel === "stable" && isPlaceholderVersion(to)) || to === "0.0.0") {
    return {
      code: "no-stable-release",
      message:
        channel === "stable"
          ? `No stable release of ${PACKAGE_NAME} exists yet (${channelTag(channel)} is ${to}). Run ${PACKAGE_NAME} update --channel dev, or install with npm install -g ${PACKAGE_NAME}@dev.`
          : `${to} is not a published ${PACKAGE_NAME} build. Run ${PACKAGE_NAME} update --channel dev to see the latest dev build.`,
    };
  }
  if (compareVersions(to, from) < 0 && !options.explicitChannel) {
    return {
      code: "downgrade",
      message: `Refusing to change ${from} to the older ${to} (${channel}). Run ${PACKAGE_NAME} update --channel ${channel} to downgrade.`,
    };
  }
  return null;
};

const real = (candidate: string): string => {
  try {
    return realpathSync(candidate);
  } catch {
    return path.resolve(candidate);
  }
};

/** True when the running package is the global npm install under `npm root -g`. */
export const isGlobalNpmInstall = (
  packageRoot: string,
  npmRootGlobal: string,
  platform: NodeJS.Platform = process.platform
): boolean => {
  const expected = real(path.join(npmRootGlobal, PACKAGE_NAME));
  const actual = real(packageRoot);
  return platform === "win32"
    ? actual.toLowerCase() === expected.toLowerCase()
    : actual === expected;
};

/** The installed package's root: dist/server is two folders below it. */
export const packageRoot = () => fileURLToPath(new URL("../../", import.meta.url));

type CaptureRunner = (
  command: string,
  args: string[],
  options: { shell: boolean; env: Env; timeoutMs: number }
) => Promise<{ code: number; stdout: string }>;

const capture: CaptureRunner = (command, args, { shell, env, timeoutMs }) =>
  spawnTimed({ command, args, shell, env, mode: "capture", timeoutMs });

/** `npm root -g`, respecting the user's npm config, registry, and proxy from the environment. */
export const npmRootGlobal = async (
  env: Env = process.env,
  run: CaptureRunner = capture,
  platform: NodeJS.Platform = process.platform,
  execPath: string = process.execPath
): Promise<string> => {
  const { command, args, shell } = npmInvocation(["root", "-g"], platform, execPath);
  const { code, stdout } = await run(command, args, { shell, env, timeoutMs: NPM_VIEW_TIMEOUT_MS });
  if (code !== 0 || !stdout.trim()) throw new Error("npm root -g failed");
  return stdout.trim();
};

/** The version the channel's dist-tag points at: `npm view <pkg>@<tag> version`, strictly validated. */
export const npmViewVersion = async (
  channel: Channel,
  env: Env = process.env,
  run: CaptureRunner = capture,
  platform: NodeJS.Platform = process.platform,
  execPath: string = process.execPath
): Promise<string> => {
  const spec = `${PACKAGE_NAME}@${channelTag(channel)}`;
  const { command, args, shell } = npmInvocation(["view", spec, "version"], platform, execPath);
  const { code, stdout } = await run(command, args, { shell, env, timeoutMs: NPM_VIEW_TIMEOUT_MS });
  const version = stdout.trim();
  if (code !== 0 || !isValidVersion(version)) throw new Error(`npm view ${spec} version failed`);
  return version;
};

/**
 * The shim users actually invoke, resolved from the npm global root: `<prefix>/tailory.cmd` on
 * Windows (root is `<prefix>/node_modules`), `<prefix>/bin/tailory` elsewhere (root is
 * `<prefix>/lib/node_modules`).
 */
export const globalShimPath = (
  npmRootG: string,
  platform: NodeJS.Platform = process.platform
): string =>
  platform === "win32"
    ? path.join(path.dirname(npmRootG), `${PACKAGE_NAME}.cmd`)
    : path.join(path.dirname(npmRootG), "..", "bin", PACKAGE_NAME);

export type UpdateDeps = {
  installedVersion: string;
  packageRootPath: string;
  npmRootGlobal: () => Promise<string>;
  npmViewVersion: (channel: Channel) => Promise<string>;
  /** Stops a running background Tailory; "foreground" when one runs in a terminal (left alone). */
  stopRunning: (io: Io) => Promise<"stopped" | "not-running" | "foreground" | "failed">;
  /** `npm install -g <pkg>@<exact version>`; resolves with its exit code. */
  installGlobal: (exactVersion: string) => Promise<number>;
  /** Runs the newly installed shim's --version in a new process. */
  verifyInstalled: (expectedVersion: string) => Promise<string>;
  /** Whether the previously installed binary still answers --version. */
  oldBinaryAnswers: () => Promise<boolean>;
  /** Relaunches the previously running background Tailory. Resolves true when it answers again. */
  relaunchBackground: () => Promise<boolean>;
  /** Whether the stored skill preference is "installed". */
  skillInstalled: () => boolean;
  /** Runs the new binary's `skill install`. Resolves true when it succeeded. */
  refreshSkill: () => Promise<boolean>;
  io: Io;
};

export type UpdateOptions = {
  channel?: Channel;
  explicitChannel: boolean;
  check: boolean;
  json: boolean;
};

export class UpdateUsageError extends Error {
  override name = "UpdateUsageError";
}

export const UPDATE_USAGE = `Usage: tailory update [--channel dev|stable] [--check] [--json]

Updates a global npm install of tailory. --check only reports the installed
version, the channel target, and whether an update is available.
The channel defaults from the installed version (dev builds track dev).`;

/** Parses the arguments after `update`. Throws UpdateUsageError on bad flags. */
export const parseUpdateArgs = (
  argv: string[]
): Omit<UpdateOptions, "json"> & { json: boolean; help: boolean } => {
  let channel: Channel | undefined;
  let check = false;
  let json = false;
  let help = false;
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index] as string;
    if (arg === "--check") check = true;
    else if (arg === "--json") json = true;
    else if (arg === "-h" || arg === "--help") help = true;
    else if (arg === "--channel" || arg.startsWith("--channel=")) {
      const value = arg === "--channel" ? argv[++index] : arg.slice("--channel=".length);
      if (value !== "dev" && value !== "stable")
        throw new UpdateUsageError(`--channel takes dev or stable, not ${value ?? "nothing"}`);
      channel = value;
    } else throw new UpdateUsageError(`Unknown option ${arg}`);
  }
  return { channel, explicitChannel: channel !== undefined, check, json, help };
};

/**
 * Runs `tailory update`. Resolves with the exit code; in JSON mode the only stdout line is the
 * result object and progress goes to stderr.
 */
export const runUpdate = async (argv: string[], deps: UpdateDeps): Promise<number> => {
  const jsonRequested = argv.includes("--json");
  let parsed: ReturnType<typeof parseUpdateArgs>;
  try {
    parsed = parseUpdateArgs(argv);
  } catch (error) {
    if (!(error instanceof UpdateUsageError)) throw error;
    if (jsonRequested) {
      const result: UpdateResult = {
        ok: false,
        channel: inferChannel(deps.installedVersion),
        from: deps.installedVersion,
        to: null,
        updated: false,
        skillRefreshed: false,
        code: "usage",
      };
      deps.io.out(JSON.stringify(result));
    } else {
      deps.io.err(error.message);
      deps.io.err("Run tailory update --help for the options.");
    }
    return 2;
  }
  if (parsed.help) {
    deps.io.out(UPDATE_USAGE);
    return 0;
  }

  const channel = parsed.channel ?? inferChannel(deps.installedVersion);
  const progress: Io = parsed.json
    ? { out: (line) => deps.io.err(line), err: (line) => deps.io.err(line) }
    : deps.io;
  const finish = (result: UpdateResult, human: string[], code: number): number => {
    if (parsed.json) deps.io.out(JSON.stringify(result));
    else for (const line of human) (code === 0 ? deps.io.out : deps.io.err)(line);
    return code;
  };
  const fail = (code: UpdateCode, to: string | null, lines: string[]): number =>
    finish(
      {
        ok: false,
        channel,
        from: deps.installedVersion,
        to,
        updated: false,
        skillRefreshed: false,
        code,
      },
      lines,
      1
    );

  const lookupTarget = async (): Promise<string> => {
    const found = (await deps.npmViewVersion(channel)).trim();
    if (!isValidVersion(found)) throw new Error(`npm view returned ${JSON.stringify(found)}`);
    return found;
  };
  const lookupFailure = (): number =>
    fail("npm-error", null, [
      `Couldn't look up ${PACKAGE_NAME}@${channelTag(channel)} with npm view. Check your npm registry and network, then run tailory update again.`,
    ]);

  // --check is read-only and works for any install method: it reports the target, the install
  // method, and why an actual update would be refused, exiting 0 unless the lookup itself fails.
  if (parsed.check) {
    let installMethod: InstallMethod = "unsupported";
    try {
      const rootGlobal = await deps.npmRootGlobal();
      if (isGlobalNpmInstall(deps.packageRootPath, rootGlobal)) installMethod = "global-npm";
    } catch {}
    let checkedTarget: string;
    try {
      checkedTarget = await lookupTarget();
    } catch {
      return finish(
        {
          ok: false,
          channel,
          from: deps.installedVersion,
          to: null,
          updated: false,
          skillRefreshed: false,
          code: "npm-error",
          updateAvailable: false,
          installMethod,
        },
        [
          `Couldn't look up ${PACKAGE_NAME}@${channelTag(channel)} with npm view. Check your npm registry and network, then run tailory update --check again.`,
        ],
        1
      );
    }
    const refusal = updateRefusal({
      from: deps.installedVersion,
      to: checkedTarget,
      channel,
      explicitChannel: parsed.explicitChannel,
    });
    let code: UpdateCode | undefined;
    let note: string | undefined;
    if (installMethod === "unsupported") {
      code = "unsupported-install";
      note = `An update would be refused (unsupported-install): this is not a global npm install. Install with npm install -g ${PACKAGE_NAME}@${channelTag(channel)}.`;
    } else if (refusal) {
      code = refusal.code;
      note = `An update would be refused (${refusal.code}): ${refusal.message}`;
    }
    const available = compareVersions(checkedTarget, deps.installedVersion) !== 0;
    return finish(
      {
        ok: true,
        channel,
        from: deps.installedVersion,
        to: checkedTarget,
        updated: false,
        skillRefreshed: false,
        updateAvailable: available,
        installMethod,
        ...(note ? { note, code } : {}),
      },
      [
        `Installed: ${PACKAGE_NAME} ${deps.installedVersion} (${channel} channel)`,
        `Latest ${channel}: ${checkedTarget}`,
        `Install: ${installMethod === "global-npm" ? "global npm" : "not a global npm install"}`,
        available && !note
          ? `Update available. Run ${PACKAGE_NAME} update${parsed.explicitChannel ? ` --channel ${channel}` : ""}.`
          : available
            ? `Latest ${channel} is ${checkedTarget}.`
            : "You're up to date.",
        ...(note ? [note] : []),
      ],
      0
    );
  }

  // Installing proceeds only for a global npm install.
  let rootGlobal: string | undefined;
  try {
    rootGlobal = await deps.npmRootGlobal();
  } catch {
    rootGlobal = undefined;
  }
  if (!rootGlobal || !isGlobalNpmInstall(deps.packageRootPath, rootGlobal)) {
    const command = `npm install -g ${PACKAGE_NAME}@${channelTag(channel)}`;
    return fail("unsupported-install", null, [
      `tailory update works with a global npm install. Install or update it with: ${command}`,
    ]);
  }

  let target: string;
  try {
    target = await lookupTarget();
  } catch {
    return lookupFailure();
  }

  const refusal = updateRefusal({
    from: deps.installedVersion,
    to: target,
    channel,
    explicitChannel: parsed.explicitChannel,
  });
  if (refusal) return fail(refusal.code, target, [refusal.message]);

  const comparison = compareVersions(target, deps.installedVersion);
  if (comparison === 0) {
    return finish(
      {
        ok: true,
        channel,
        from: deps.installedVersion,
        to: target,
        updated: false,
        skillRefreshed: false,
      },
      [
        `${PACKAGE_NAME} ${deps.installedVersion} is already the latest ${channel} release (${target}).`,
      ],
      0
    );
  }

  const stopped = await deps.stopRunning(progress);
  if (stopped === "failed") {
    return fail("stop-failed", target, [
      "Tailory is running but couldn't be stopped gracefully, so nothing was changed. Run tailory stop, then tailory update again.",
    ]);
  }
  if (stopped === "stopped") progress.out("Stopped the running Tailory.");
  if (stopped === "foreground") {
    return fail("foreground-running", target, [
      `Tailory is running in a terminal, so the update stops here without replacing files under it. Stop it with Ctrl+C there, then run ${PACKAGE_NAME} update again.`,
    ]);
  }

  // After a failed install or verify, never leave a stopped Tailory silently down: restart the
  // previous background Tailory when its binary still answers, and say how to recover either way.
  const recoveryLines = async (firstLine: string): Promise<string[]> => {
    const answers = await deps.oldBinaryAnswers().catch(() => false);
    const relaunched =
      stopped === "stopped" && answers ? await deps.relaunchBackground().catch(() => false) : false;
    const lines = [
      firstLine,
      ...(relaunched
        ? ["Restarted the previous Tailory in the background."]
        : stopped === "stopped"
          ? ["Tailory is not running now."]
          : []),
      answers
        ? `Run ${PACKAGE_NAME} ui to start Tailory again.`
        : `Reinstall the previous version with npm install -g ${PACKAGE_NAME}@${deps.installedVersion}, then run ${PACKAGE_NAME} ui.`,
    ];
    // The recovery lines go to stderr in both modes (JSON stdout stays the one object).
    for (const line of lines.slice(1)) progress.err(line);
    return [firstLine];
  };

  let installCode: number;
  try {
    installCode = await deps.installGlobal(target);
  } catch {
    installCode = -1;
  }
  if (installCode !== 0) {
    return fail(
      "install-failed",
      target,
      await recoveryLines(
        `npm install -g ${PACKAGE_NAME}@${target} failed. Nothing was verified; run tailory update again, or install with npm install -g ${PACKAGE_NAME}@${channelTag(channel)}.`
      )
    );
  }

  let verified: string;
  try {
    verified = (await deps.verifyInstalled(target)).trim();
  } catch {
    verified = "";
  }
  if (verified !== target) {
    return fail(
      "verify-failed",
      target,
      await recoveryLines(
        `Updated files landed, but the new ${PACKAGE_NAME} --version answered "${verified || "nothing"}", not ${target}. Run ${PACKAGE_NAME} --version to check.`
      )
    );
  }

  let skillRefreshed = false;
  if (deps.skillInstalled()) {
    skillRefreshed = await deps.refreshSkill();
    if (!skillRefreshed) {
      progress.err(
        `The agent skill is now stale. Run ${PACKAGE_NAME} skill install to refresh it.`
      );
    }
  }

  return finish(
    {
      ok: true,
      channel,
      from: deps.installedVersion,
      to: target,
      updated: true,
      skillRefreshed,
    },
    [
      `Updated ${PACKAGE_NAME} ${deps.installedVersion} → ${target} (${channel}).`,
      ...(skillRefreshed ? ["Agent skill refreshed."] : []),
    ],
    0
  );
};

/**
 * Runs npm/npx with inherited stdio; in JSON mode its stdout is drained, not printed. Spawning
 * goes through node's own CLI script with no shell (see `toolInvocation`), so the exact version
 * in the arguments is never reinterpreted by a shell.
 */
const inherit = async (
  tool: "npm" | "npx",
  args: string[],
  env: Env,
  json: boolean
): Promise<number> => {
  const { command, args: argv, shell } = toolInvocation(tool, args);
  const { code } = await spawnTimed({
    command,
    args: argv,
    shell,
    env,
    mode: json ? "drain" : "inherit",
    timeoutMs: NPM_INSTALL_TIMEOUT_MS,
  });
  return code;
};

/**
 * Stops a background Tailory through `tailory stop`'s own path and waits until it lets go of the
 * data folder, so the package files are free before npm replaces them.
 */
export const stopRunningForUpdate =
  (config: Config, timeoutMs = 60_000) =>
  async (io: Io): Promise<"stopped" | "not-running" | "foreground" | "failed"> => {
    const info = runningServer(config.dataDir);
    if (!info) return "not-running";
    if (!info.background) return "foreground";
    if ((await runStop(config, io)) !== 0) return "failed";
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (lockHolder(lockFile(config.dataDir))?.pid !== info.pid) return "stopped";
      await delay(100);
    }
    return lockHolder(lockFile(config.dataDir))?.pid === info.pid ? "failed" : "stopped";
  };

/**
 * Runs the new binary's `skill install` for the refresh: stdin ignored and stdout piped, so the
 * child can never be interactive (no picker) even when update itself runs in a terminal.
 */
const runNodeBin = async (bin: string, args: string[], env: Env): Promise<number> => {
  // The child runs `skill install`, whose own Skills CLI call times out at 300s; the parent
  // allowance (the install budget) only bounds the whole refresh.
  const { code } = await spawnTimed({
    command: process.execPath,
    args: [bin, ...args],
    env,
    mode: "drain",
    timeoutMs: NPM_INSTALL_TIMEOUT_MS,
  });
  return code;
};

/** The port a server.json URL names, or the default when it names none. */
export const portOfServerUrl = (url: string): number => {
  try {
    const port = Number(new URL(url).port);
    return port > 0 && port <= 65535 ? port : DEFAULT_PORT;
  } catch {
    return DEFAULT_PORT;
  }
};

/** Runs the installed shim's --version: the executable users actually invoke. */
const captureShimVersion = async (shim: string, env: Env): Promise<string> => {
  const { code, stdout } = await spawnTimed({
    command: shim,
    // Only the fixed `--version` argument ever reaches this shell (.cmd shim on Windows).
    args: ["--version"],
    shell: process.platform === "win32",
    env,
    mode: "capture",
    timeoutMs: VERIFY_TIMEOUT_MS,
  });
  if (code !== 0) throw new Error(`${shim} --version exited ${code}`);
  return stdout;
};

const captureNodeBin = async (bin: string, args: string[], env: Env): Promise<string> => {
  const { code, stdout } = await spawnTimed({
    command: process.execPath,
    args: [bin, ...args],
    env,
    mode: "capture",
    timeoutMs: VERIFY_TIMEOUT_MS,
  });
  if (code !== 0) throw new Error(`${bin} ${args.join(" ")} exited ${code}`);
  return stdout;
};

/** The production wiring for `tailory update`. */
export const runUpdateCommand = (
  argv: string[],
  options: { env?: Env; installedVersion: string; io: Io }
): Promise<number> => {
  const env = options.env ?? process.env;
  const json = argv.includes("--json");
  const root = packageRoot();
  // Update manages files, not a listener: the data folder is the standard one, whatever PORT says.
  const config: Config = {
    port: DEFAULT_PORT,
    dataDir: standardDataDir(process.platform, env, homedir()),
  };
  let rootGlobal: string | undefined;
  let stoppedPort: number | undefined;
  const newBin = () =>
    path.join(rootGlobal ?? path.join(root, "node_modules"), PACKAGE_NAME, "bin", "tailory.mjs");
  const oldBin = path.join(root, "bin", "tailory.mjs");
  const deps: UpdateDeps = {
    installedVersion: options.installedVersion,
    packageRootPath: root,
    npmRootGlobal: async () => {
      rootGlobal = await npmRootGlobal(env);
      return rootGlobal;
    },
    npmViewVersion: (channel) => npmViewVersion(channel, env),
    stopRunning: async (io) => {
      // Remember the stopped server's actual port (from server.json) for a possible relaunch.
      const info = runningServer(config.dataDir);
      if (info?.background) stoppedPort = portOfServerUrl(info.url);
      return stopRunningForUpdate(config)(io);
    },
    installGlobal: (exactVersion) =>
      inherit("npm", ["install", "-g", `${PACKAGE_NAME}@${exactVersion}`], env, json),
    verifyInstalled: async () => {
      if (!rootGlobal) return captureNodeBin(newBin(), ["--version"], env);
      try {
        return await captureShimVersion(globalShimPath(rootGlobal), env);
      } catch {
        // A spaced global prefix can break the shell-spawned .cmd shim; the JS bin through
        // node (no shell) is the fallback proof the new install runs.
        return captureNodeBin(newBin(), ["--version"], env);
      }
    },
    oldBinaryAnswers: async () => {
      try {
        await captureNodeBin(oldBin, ["--version"], env);
        return true;
      } catch {
        return false;
      }
    },
    relaunchBackground: async () => {
      try {
        const child = launchBackground(
          oldBin,
          { ...config, port: stoppedPort ?? config.port },
          env
        );
        child.unref();
        const deadline = Date.now() + 15_000;
        while (Date.now() < deadline) {
          if (runningServer(config.dataDir)) return true;
          await delay(100);
        }
        return false;
      } catch {
        return false;
      }
    },
    skillInstalled: () => readSkillPreference(config.dataDir)?.choice === "installed",
    refreshSkill: async () => {
      try {
        return (await runNodeBin(newBin(), ["skill", "install"], env)) === 0;
      } catch {
        return false;
      }
    },
    io: options.io,
  };
  return runUpdate(argv, deps);
};
