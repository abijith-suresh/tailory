import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  channelTag,
  compareVersions,
  globalShimPath,
  inferChannel,
  isGlobalNpmInstall,
  isPlaceholderVersion,
  isValidVersion,
  NPM_INSTALL_TIMEOUT_MS,
  NPM_VIEW_TIMEOUT_MS,
  npmInvocation,
  npmRootGlobal,
  npmViewVersion,
  parseUpdateArgs,
  portOfServerUrl,
  runUpdate,
  type UpdateDeps,
  updateRefusal,
  UpdateUsageError,
  VERIFY_TIMEOUT_MS,
} from "./update";
import { SKILLS_CLI_TIMEOUT_MS, spawnTimed } from "./skill";

const temps: string[] = [];
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const tempDir = (prefix: string) => {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
};

/** A fake node install whose npm CLI stub logs argv and answers root/view from env vars. */
const fakeNodeTree = () => {
  const root = tempDir("tailory-fake-node-");
  const binDir = path.join(root, "bin");
  const cliDir = path.join(root, "lib", "node_modules", "npm", "bin");
  mkdirSync(binDir, { recursive: true });
  mkdirSync(cliDir, { recursive: true });
  const node = path.join(binDir, process.platform === "win32" ? "node.exe" : "node");
  symlinkSync(process.execPath, node);
  const log = path.join(root, "npm-calls.jsonl");
  writeFileSync(
    path.join(cliDir, "npm-cli.js"),
    [
      'const fs = require("node:fs");',
      'fs.appendFileSync(process.env.FAKE_NPM_LOG, JSON.stringify(process.argv.slice(2)) + "\\n");',
      "const a = process.argv.slice(2);",
      'if (a[0] === "root") console.log(process.env.FAKE_GLOBAL_ROOT);',
      'else if (a[0] === "view") console.log(process.env.FAKE_VIEW_VERSION);',
      "",
    ].join("\n")
  );
  const globalRoot = path.join(root, "global", "node_modules");
  const env = {
    ...process.env,
    FAKE_NPM_LOG: log,
    FAKE_GLOBAL_ROOT: globalRoot,
    FAKE_VIEW_VERSION: "0.0.0-dev.555",
  };
  const calls = () =>
    existsSync(log)
      ? readFileSync(log, "utf8")
          .trim()
          .split("\n")
          .filter(Boolean)
          .map((line) => JSON.parse(line) as string[])
      : [];
  return { root, node, env, globalRoot, calls };
};

describe("channel inference and versions", () => {
  it("a -dev. prerelease is dev, anything else stable", () => {
    expect(inferChannel("0.0.0-dev.20260101")).toBe("dev");
    expect(inferChannel("1.4.0-dev.2")).toBe("dev");
    expect(inferChannel("1.4.0")).toBe("stable");
    expect(inferChannel("0.0.0")).toBe("stable");
    expect(channelTag("dev")).toBe("dev");
    expect(channelTag("stable")).toBe("latest");
  });

  it("compares versions by semver order", () => {
    expect(compareVersions("0.0.0-dev.200", "0.0.0-dev.100")).toBeGreaterThan(0);
    expect(compareVersions("1.0.0", "0.0.0-dev.999")).toBeGreaterThan(0);
    expect(compareVersions("1.0.0-dev.1", "1.0.0")).toBeLessThan(0);
    expect(compareVersions("1.0.0", "1.0.0")).toBe(0);
  });

  it("placeholders include bare 0.0.0, and version validation is strict", () => {
    expect(isPlaceholderVersion("0.0.0")).toBe(true);
    expect(isPlaceholderVersion("0.0.0-dev.123")).toBe(true);
    expect(isPlaceholderVersion("0.1.0-dev.1")).toBe(false);
    expect(isValidVersion("0.0.0-dev.20261215")).toBe(true);
    expect(isValidVersion("1.2.3")).toBe(true);
    for (const bad of ["1.0.0 & calc &", "1.0.0 %PATH%", '1.0.0"evil', "1.0", "v1.2.3", ""]) {
      expect(isValidVersion(bad), bad).toBe(false);
    }
  });

  it("per-call timeouts are the specified budgets", () => {
    expect(NPM_VIEW_TIMEOUT_MS).toBe(120_000);
    expect(NPM_INSTALL_TIMEOUT_MS).toBe(600_000);
    expect(VERIFY_TIMEOUT_MS).toBe(60_000);
    expect(SKILLS_CLI_TIMEOUT_MS).toBe(300_000);
  });
});

describe("spawnTimed", () => {
  it("kills a hung command (SIGTERM, then SIGKILL) instead of hanging", async () => {
    const started = Date.now();
    const { code } = await spawnTimed({
      command: process.execPath,
      args: ["-e", "setTimeout(() => {}, 60_000)"],
      mode: "capture",
      timeoutMs: 150,
      killGraceMs: 100,
    });
    expect(code).toBe(-1);
    expect(Date.now() - started).toBeLessThan(10_000);
  });

  it("captures stdout and the exit code on a normal run", async () => {
    const { code, stdout } = await spawnTimed({
      command: process.execPath,
      args: ["-e", "process.stdout.write('hi')"],
      mode: "capture",
      timeoutMs: 10_000,
    });
    expect({ code, stdout }).toEqual({ code: 0, stdout: "hi" });
  });
});

describe("updateRefusal", () => {
  it("refuses a placeholder as the stable target with no-stable-release, even when named", () => {
    for (const to of ["0.0.0-dev.200", "0.0.0"]) {
      expect(
        updateRefusal({ from: "0.0.0-dev.100", to, channel: "stable", explicitChannel: true })
          ?.code,
        to
      ).toBe("no-stable-release");
    }
    expect(
      updateRefusal({
        from: "0.0.0-dev.100",
        to: "0.0.0-dev.200",
        channel: "dev",
        explicitChannel: false,
      })
    ).toBeNull();
    expect(
      updateRefusal({ from: "1.0.0", to: "0.0.0", channel: "dev", explicitChannel: true })?.code
    ).toBe("no-stable-release");
  });

  it("refuses a silent downgrade with its own code, allows a named one", () => {
    expect(
      updateRefusal({ from: "2.0.0", to: "1.0.0", channel: "stable", explicitChannel: false })?.code
    ).toBe("downgrade");
    expect(
      updateRefusal({ from: "2.0.0", to: "1.0.0", channel: "stable", explicitChannel: true })
    ).toBeNull();
    expect(
      updateRefusal({ from: "1.0.0", to: "1.0.1", channel: "stable", explicitChannel: false })
    ).toBeNull();
  });
});

describe("parseUpdateArgs and the npm invocation", () => {
  it("parses channel, check, json, and the = form", () => {
    expect(parseUpdateArgs([])).toEqual({
      channel: undefined,
      explicitChannel: false,
      check: false,
      json: false,
      help: false,
    });
    expect(parseUpdateArgs(["--channel", "dev", "--check", "--json"])).toEqual({
      channel: "dev",
      explicitChannel: true,
      check: true,
      json: true,
      help: false,
    });
    expect(parseUpdateArgs(["--channel=stable"]).channel).toBe("stable");
    expect(() => parseUpdateArgs(["--channel", "beta"])).toThrow(UpdateUsageError);
    expect(() => parseUpdateArgs(["--force"])).toThrow(UpdateUsageError);
    expect(() => parseUpdateArgs(["--channel"])).toThrow(UpdateUsageError);
  });

  it("spawns node's npm-cli.js with no shell; .cmd is only a fallback", () => {
    const { node, globalRoot } = fakeNodeTree();
    const invocation = npmInvocation(["install", "-g", "tailory@1.0.0"], process.platform, node);
    expect(invocation.shell).toBe(false);
    expect(invocation.command).toBe(node);
    expect(invocation.args[0]).toContain("npm-cli.js");
    expect(invocation.args.slice(1)).toEqual(["install", "-g", "tailory@1.0.0"]);

    expect(npmInvocation(["root", "-g"], "win32", "/no/such/node.exe")).toEqual({
      command: "npm.cmd",
      args: ["root", "-g"],
      shell: true,
    });

    // The shim users invoke, from the global root, on both platforms.
    expect(globalShimPath(globalRoot, "win32")).toBe(
      path.join(path.dirname(globalRoot), "tailory.cmd")
    );
    expect(globalShimPath(globalRoot, "linux")).toBe(
      path.join(path.dirname(globalRoot), "..", "bin", "tailory")
    );
  });
});

describe("isGlobalNpmInstall", () => {
  it("matches only the package under npm root -g", () => {
    const root = tempDir("tailory-global-");
    const globalRoot = path.join(root, "lib", "node_modules");
    const installed = path.join(globalRoot, "tailory");
    mkdirSync(installed, { recursive: true });
    expect(isGlobalNpmInstall(installed, globalRoot)).toBe(true);
    expect(
      isGlobalNpmInstall(path.join(root, "_npx", "abc", "node_modules", "tailory"), globalRoot)
    ).toBe(false);
    expect(isGlobalNpmInstall(path.join(root, "checkout", "apps", "app"), globalRoot)).toBe(false);
  });
});

const setup = (overrides: Partial<UpdateDeps> = {}) => {
  const out: string[] = [];
  const err: string[] = [];
  const calls: string[] = [];
  const deps: UpdateDeps = {
    installedVersion: "0.0.0-dev.100",
    packageRootPath: "/global/lib/node_modules/tailory",
    npmRootGlobal: async () => {
      calls.push("root");
      return "/global/lib/node_modules";
    },
    npmViewVersion: async (channel) => {
      calls.push(`view:${channel}`);
      return "0.0.0-dev.200";
    },
    stopRunning: async () => {
      calls.push("stop");
      return "not-running";
    },
    installGlobal: async (version) => {
      calls.push(`install:${version}`);
      return 0;
    },
    verifyInstalled: async (version) => {
      calls.push(`verify:${version}`);
      return version;
    },
    oldBinaryAnswers: async () => true,
    relaunchBackground: async () => {
      calls.push("relaunch");
      return true;
    },
    skillInstalled: () => false,
    refreshSkill: async () => {
      calls.push("skill");
      return true;
    },
    io: {
      out: (line) => out.push(line),
      err: (line) => err.push(line),
    },
    ...overrides,
  };
  return { deps, out, err, calls };
};

describe("stamped dev-build versions", () => {
  // The dev-build workflow stamps package.json to 0.0.0-dev.<UTC timestamp> before packing. The
  // current version is injected into runUpdate (never read from package.json here), so these
  // outcomes hold stamped or not — stamped builds infer `dev` and compare by timestamp number.
  const stamped = "0.0.0-dev.20261215130111";
  const nextStamp = "0.0.0-dev.20261215130112";

  it("infers dev from a stamped version and updates to the next stamp without naming a channel", async () => {
    const { deps, out } = setup({
      installedVersion: stamped,
      npmViewVersion: async () => nextStamp,
    });
    expect(await runUpdate([], deps)).toBe(0);
    expect(out.join("\n")).toContain(`${stamped} → ${nextStamp} (dev)`);
  });

  it("refuses an older stamp as a downgrade, whatever the working tree version is", async () => {
    const { deps, out } = setup({
      installedVersion: nextStamp,
      npmViewVersion: async () => stamped,
    });
    expect(await runUpdate(["--json"], deps)).toBe(1);
    expect(JSON.parse(out.join("\n"))).toMatchObject({ code: "downgrade", channel: "dev" });
  });

  it("the bare unstamped 0.0.0 infers stable (and only stable refuses its placeholder target)", () => {
    expect(inferChannel("0.0.0")).toBe("stable");
    expect(inferChannel(stamped)).toBe("dev");
    expect(compareVersions(nextStamp, stamped)).toBeGreaterThan(0);
  });
});

describe("runUpdate --check (read-only, any install method)", () => {
  it("reports from, to, channel, updateAvailable, and installMethod, exiting 0", async () => {
    const { deps, out, calls } = setup();
    expect(await runUpdate(["--check", "--json"], deps)).toBe(0);
    expect(JSON.parse(out.join("\n"))).toEqual({
      ok: true,
      channel: "dev",
      from: "0.0.0-dev.100",
      to: "0.0.0-dev.200",
      updated: false,
      skillRefreshed: false,
      updateAvailable: true,
      installMethod: "global-npm",
    });
    expect(calls).toEqual(["root", "view:dev"]);
  });

  it("works outside a global install, with a refusal note and exit 0", async () => {
    const { deps, out } = setup({ packageRootPath: "/home/ada/checkout/apps/app" });
    expect(await runUpdate(["--check", "--json"], deps)).toBe(0);
    const result = JSON.parse(out.join("\n"));
    expect(result).toMatchObject({
      ok: true,
      updateAvailable: true,
      installMethod: "unsupported",
      code: "unsupported-install",
    });
    expect(result.note).toContain("npm install -g tailory@dev");
  });

  it("notes a downgrade or placeholder instead of failing", async () => {
    const downgrade = setup({
      installedVersion: "0.0.0-dev.200",
      npmViewVersion: async () => "0.0.0-dev.100",
    });
    expect(await runUpdate(["--check", "--json"], downgrade.deps)).toBe(0);
    expect(JSON.parse(downgrade.out.join("\n"))).toMatchObject({
      updateAvailable: true,
      code: "downgrade",
    });

    const placeholder = setup({
      installedVersion: "1.0.0",
      npmViewVersion: async () => "0.0.0-dev.200",
    });
    expect(await runUpdate(["--check", "--json"], placeholder.deps)).toBe(0);
    expect(JSON.parse(placeholder.out.join("\n"))).toMatchObject({
      channel: "stable",
      code: "no-stable-release",
    });
  });

  it("exits 1 only when the lookup itself fails", async () => {
    const { deps, out } = setup({
      npmViewVersion: async () => {
        throw new Error("offline");
      },
    });
    expect(await runUpdate(["--check", "--json"], deps)).toBe(1);
    expect(JSON.parse(out.join("\n"))).toMatchObject({
      ok: false,
      code: "npm-error",
      updateAvailable: false,
      installMethod: "global-npm",
    });
  });

  it("reports up to date at the target version", async () => {
    const { deps, out } = setup({ npmViewVersion: async () => "0.0.0-dev.100" });
    expect(await runUpdate(["--check"], deps)).toBe(0);
    expect(out.join("\n")).toContain("up to date");
  });
});

describe("runUpdate", () => {
  it("stops, installs the exact version, verifies, refreshes the skill, prints old → new", async () => {
    const order: string[] = [];
    const { deps, out } = setup({
      stopRunning: async () => {
        order.push("stop");
        return "stopped";
      },
      skillInstalled: () => true,
      refreshSkill: async () => {
        order.push("skill");
        return true;
      },
    });
    const install = deps.installGlobal;
    deps.installGlobal = async (version) => {
      order.push("install");
      return install(version);
    };
    const verify = deps.verifyInstalled;
    deps.verifyInstalled = async (version) => {
      order.push("verify");
      return verify(version);
    };
    expect(await runUpdate([], deps)).toBe(0);
    expect(order).toEqual(["stop", "install", "verify", "skill"]);
    expect(out.join("\n")).toContain("0.0.0-dev.100 → 0.0.0-dev.200");
    expect(out.join("\n")).toContain("dev");
  });

  it("does not refresh the skill when the preference is declined", async () => {
    const refreshSkill = vi.fn(async () => true);
    const { deps } = setup({ refreshSkill });
    expect(await runUpdate(["--json"], deps)).toBe(0);
    expect(refreshSkill).not.toHaveBeenCalled();
  });

  it("a failed skill refresh after a successful update is ok:true exit 0 with a warning", async () => {
    const { deps, out, err } = setup({
      skillInstalled: () => true,
      refreshSkill: async () => false,
    });
    expect(await runUpdate(["--json"], deps)).toBe(0);
    expect(JSON.parse(out.join("\n"))).toMatchObject({
      ok: true,
      updated: true,
      skillRefreshed: false,
    });
    expect(err.join("\n")).toContain("tailory skill install");
  });

  it("refuses an npx or checkout install with the exact command and code", async () => {
    const { deps, out } = setup({
      packageRootPath: "/home/ada/.npm/_npx/x/node_modules/tailory",
    });
    expect(await runUpdate(["--json"], deps)).toBe(1);
    expect(JSON.parse(out.join("\n"))).toMatchObject({
      ok: false,
      code: "unsupported-install",
      updated: false,
    });
    const human = setup({ packageRootPath: "/home/ada/checkout/apps/app" });
    expect(await runUpdate([], human.deps)).toBe(1);
    expect(human.err.join("\n")).toContain("npm install -g tailory@dev");
    expect(human.err.join("\n")).not.toContain("sudo");
  });

  it("refuses under a foreground terminal Tailory and installs nothing", async () => {
    const installGlobal = vi.fn(async () => 0);
    const { deps, err } = setup({ stopRunning: async () => "foreground", installGlobal });
    expect(await runUpdate([], deps)).toBe(1);
    expect(installGlobal).not.toHaveBeenCalled();
    expect(err.join("\n")).toContain("Stop it with Ctrl+C there");
  });

  it("refuses a silent downgrade (code downgrade) but allows an explicitly named channel", async () => {
    const older = setup({
      installedVersion: "0.0.0-dev.200",
      npmViewVersion: async () => "0.0.0-dev.100",
    });
    expect(await runUpdate(["--json"], older.deps)).toBe(1);
    expect(JSON.parse(older.out.join("\n"))).toMatchObject({ code: "downgrade" });
    const named = setup({
      installedVersion: "0.0.0-dev.200",
      npmViewVersion: async () => "0.0.0-dev.100",
    });
    expect(await runUpdate(["--channel", "dev"], named.deps)).toBe(0);
  });

  it("already latest is a quiet success", async () => {
    const { deps, out } = setup({ npmViewVersion: async () => "0.0.0-dev.100" });
    expect(await runUpdate([], deps)).toBe(0);
    expect(out.join("\n")).toContain("already the latest");
  });

  it("a hostile version from npm view is never installed", async () => {
    const installGlobal = vi.fn(async () => 0);
    const { deps, out } = setup({
      npmViewVersion: async () => "1.0.0 & calc &",
      installGlobal,
    });
    expect(await runUpdate(["--json"], deps)).toBe(1);
    expect(JSON.parse(out.join("\n"))).toMatchObject({ code: "npm-error" });
    expect(installGlobal).not.toHaveBeenCalled();
  });

  it("npm view failure is npm-error", async () => {
    const view = setup({
      npmViewVersion: async () => {
        throw new Error("offline");
      },
    });
    expect(await runUpdate([], view.deps)).toBe(1);
    expect(view.err.join("\n")).toContain("npm view");
  });

  it("a failed install relaunches the previous Tailory when its binary still answers", async () => {
    const relaunchBackground = vi.fn(async () => true);
    const { deps, err } = setup({
      stopRunning: async () => "stopped",
      installGlobal: async () => 1,
      relaunchBackground,
    });
    expect(await runUpdate([], deps)).toBe(1);
    expect(relaunchBackground).toHaveBeenCalledTimes(1);
    expect(err.join("\n")).toContain("Restarted the previous Tailory");
    expect(err.join("\n")).toContain("tailory ui");
  });

  it("a failed install with a broken old binary prints the exact reinstall recovery", async () => {
    const relaunchBackground = vi.fn(async () => true);
    const { deps, err } = setup({
      stopRunning: async () => "stopped",
      installGlobal: async () => 1,
      oldBinaryAnswers: async () => false,
      relaunchBackground,
    });
    expect(await runUpdate([], deps)).toBe(1);
    expect(relaunchBackground).not.toHaveBeenCalled();
    expect(err.join("\n")).toContain("npm install -g tailory@0.0.0-dev.100");
    expect(err.join("\n")).toContain("Tailory is not running now");
  });

  it("a verify mismatch also relaunches, and neither failure leaves it silently stopped", async () => {
    const relaunchBackground = vi.fn(async () => true);
    const { deps, err } = setup({
      stopRunning: async () => "stopped",
      verifyInstalled: async () => "0.0.0-dev.999",
      relaunchBackground,
    });
    expect(await runUpdate([], deps)).toBe(1);
    expect(relaunchBackground).toHaveBeenCalledTimes(1);
    expect(err.join("\n")).toContain("Restarted the previous Tailory");
    expect(err.join("\n")).toContain("tailory ui");
  });

  it("a spawn rejection from installGlobal routes to install-failed with recovery", async () => {
    const relaunchBackground = vi.fn(async () => true);
    const { deps, err } = setup({
      stopRunning: async () => "stopped",
      installGlobal: async () => {
        throw new Error("spawn npm ENOENT");
      },
      relaunchBackground,
    });
    expect(await runUpdate([], deps)).toBe(1);
    expect(relaunchBackground).toHaveBeenCalledTimes(1);
    expect(err.join("\n")).toContain("Restarted the previous Tailory");
  });

  it("the relaunch port comes from the stopped server's URL", () => {
    expect(portOfServerUrl("http://127.0.0.1:45123")).toBe(45123);
    expect(portOfServerUrl("http://127.0.0.1:4413")).toBe(4413);
    expect(portOfServerUrl("not a url")).toBe(4413);
  });

  it("--check human output omits 'Update available' when a refusal note is present", async () => {
    const { deps, out } = setup({
      packageRootPath: "/home/ada/checkout/apps/app",
    });
    expect(await runUpdate(["--check"], deps)).toBe(0);
    expect(out.join("\n")).not.toContain("Update available");
    expect(out.join("\n")).toContain("would be refused (unsupported-install)");
  });

  it("a failed stop changes nothing", async () => {
    const installGlobal = vi.fn(async () => 0);
    const { deps } = setup({ stopRunning: async () => "failed", installGlobal });
    expect(await runUpdate(["--json"], deps)).toBe(1);
    expect(installGlobal).not.toHaveBeenCalled();
  });

  it("the JSON shape is exactly the specified object", async () => {
    const { deps, out } = setup({ skillInstalled: () => true });
    expect(await runUpdate(["--json"], deps)).toBe(0);
    expect(JSON.parse(out.join("\n"))).toEqual({
      ok: true,
      channel: "dev",
      from: "0.0.0-dev.100",
      to: "0.0.0-dev.200",
      updated: true,
      skillRefreshed: true,
    });
  });

  it("bad flags are usage exit 2, as JSON when asked", async () => {
    const { deps, out } = setup();
    expect(await runUpdate(["--channel", "beta", "--json"], deps)).toBe(2);
    expect(JSON.parse(out.join("\n"))).toMatchObject({ ok: false, code: "usage" });
    const human = setup();
    expect(await runUpdate(["--nope"], human.deps)).toBe(2);
    expect(human.err.join("\n")).toContain("Unknown option --nope");
  });
});

describe("stubbed npm through node's npm-cli.js", () => {
  it("npm root -g and npm view run through the fake npm CLI script", async () => {
    const { node, env, globalRoot, calls } = fakeNodeTree();
    expect(await npmRootGlobal(env, undefined, process.platform, node)).toBe(globalRoot);
    expect(await npmViewVersion("dev", env, undefined, process.platform, node)).toBe(
      "0.0.0-dev.555"
    );
    expect(calls()).toEqual([
      ["root", "-g"],
      ["view", "tailory@dev", "version"],
    ]);
  });

  it("a hostile view answer is rejected by validation, not passed on", async () => {
    const { node, env } = fakeNodeTree();
    const hostile = { ...env, FAKE_VIEW_VERSION: "1.0.0 & calc &" };
    await expect(
      npmViewVersion("stable", hostile, undefined, process.platform, node)
    ).rejects.toThrow();
  });
});
