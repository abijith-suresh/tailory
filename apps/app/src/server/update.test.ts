import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  channelTag,
  compareVersions,
  inferChannel,
  isGlobalNpmInstall,
  isPlaceholderVersion,
  npmInvocation,
  npmRootGlobal,
  npmViewVersion,
  parseUpdateArgs,
  runUpdate,
  type UpdateDeps,
  updateRefusal,
  UpdateUsageError,
} from "./update";

const temps: string[] = [];
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const tempDir = (prefix: string) => {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
};

describe("channel inference", () => {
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
    expect(compareVersions("0.0.0-dev.100", "0.0.0-dev.200")).toBeLessThan(0);
    expect(compareVersions("1.0.0", "0.0.0-dev.999")).toBeGreaterThan(0);
    expect(compareVersions("1.0.0-dev.1", "1.0.0")).toBeLessThan(0);
    expect(compareVersions("1.0.0", "1.0.0")).toBe(0);
    expect(compareVersions("0.0.0-dev.100", "0.0.0-dev.100")).toBe(0);
  });

  it("spot placeholders", () => {
    expect(isPlaceholderVersion("0.0.0-dev.123")).toBe(true);
    expect(isPlaceholderVersion("0.0.0")).toBe(false);
    expect(isPlaceholderVersion("0.1.0-dev.1")).toBe(false);
  });
});

describe("updateRefusal", () => {
  it("refuses a placeholder as the stable target, even when named", () => {
    expect(
      updateRefusal({
        from: "0.0.0-dev.100",
        to: "0.0.0-dev.200",
        channel: "stable",
        explicitChannel: true,
      })?.code
    ).toBe("no-stable-release");
    expect(
      updateRefusal({
        from: "0.0.0-dev.100",
        to: "0.0.0-dev.200",
        channel: "dev",
        explicitChannel: false,
      })
    ).toBeNull();
  });

  it("refuses a silent downgrade, allows a named one", () => {
    expect(
      updateRefusal({ from: "2.0.0", to: "1.0.0", channel: "stable", explicitChannel: false })?.code
    ).toBe("no-stable-release");
    expect(
      updateRefusal({ from: "2.0.0", to: "1.0.0", channel: "stable", explicitChannel: true })
    ).toBeNull();
    expect(
      updateRefusal({ from: "1.0.0", to: "1.0.1", channel: "stable", explicitChannel: false })
    ).toBeNull();
  });
});

describe("parseUpdateArgs and the Windows npm invocation", () => {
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

  it("calls npm.cmd through a shell on Windows, npm directly elsewhere", () => {
    expect(npmInvocation(["install", "-g", "tailory@1.0.0"], "win32")).toEqual({
      command: "npm.cmd",
      args: ["install", "-g", "tailory@1.0.0"],
      shell: true,
    });
    expect(npmInvocation(["root", "-g"], "linux")).toEqual({
      command: "npm",
      args: ["root", "-g"],
      shell: false,
    });
    expect(npmInvocation(["view", "tailory@dev", "version"], "darwin").command).toBe("npm");
  });
});

describe("isGlobalNpmInstall", () => {
  it("matches only the package under npm root -g", () => {
    const root = tempDir("tailory-global-");
    const globalRoot = path.join(root, "lib", "node_modules");
    const installed = path.join(globalRoot, "tailory");
    mkdirSync(installed, { recursive: true });
    expect(isGlobalNpmInstall(installed, globalRoot)).toBe(true);
    // npx cache, a checkout, and another manager's global all sit elsewhere.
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

describe("runUpdate --check", () => {
  it("reports installed, target, and channel, and changes nothing", async () => {
    const { deps, out, calls } = setup();
    expect(await runUpdate(["--check"], deps)).toBe(0);
    expect(out.join("\n")).toContain("0.0.0-dev.100");
    expect(out.join("\n")).toContain("0.0.0-dev.200");
    expect(out.join("\n")).toContain("Update available");
    expect(calls).toEqual(["root", "view:dev"]);
  });

  it("reports up to date at the target version", async () => {
    const { deps, out } = setup({ npmViewVersion: async () => "0.0.0-dev.100" });
    expect(await runUpdate(["--check"], deps)).toBe(0);
    expect(out.join("\n")).toContain("up to date");
  });

  it("--check outside a global install is refused like update itself", async () => {
    const { deps, out } = setup({ packageRootPath: "/home/ada/checkout/apps/app" });
    expect(await runUpdate(["--check", "--json"], deps)).toBe(1);
    expect(JSON.parse(out.join("\n"))).toMatchObject({ code: "unsupported-install" });
  });

  it("refuses a placeholder stable target with the no-stable-release code", async () => {
    const { deps, out, err } = setup({
      installedVersion: "1.0.0",
      npmViewVersion: async () => "0.0.0-dev.200",
    });
    expect(await runUpdate(["--check", "--json"], deps)).toBe(1);
    const result = JSON.parse(out.join("\n"));
    expect(result).toEqual({
      ok: false,
      channel: "stable",
      from: "1.0.0",
      to: "0.0.0-dev.200",
      updated: false,
      skillRefreshed: false,
      code: "no-stable-release",
    });
    expect(err).toEqual([]);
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
    expect(await runUpdate([], deps)).toBe(0);
    expect(order).toEqual(["stop", "install", "skill"]);
    expect(out.join("\n")).toContain("0.0.0-dev.100 → 0.0.0-dev.200");
    expect(out.join("\n")).toContain("dev");
  });

  it("does not refresh the skill when the preference is declined", async () => {
    const refreshSkill = vi.fn(async () => true);
    const { deps } = setup({ refreshSkill });
    expect(await runUpdate(["--json"], deps)).toBe(0);
    expect(refreshSkill).not.toHaveBeenCalled();
  });

  it("refuses an npx or checkout install with the exact command and code", async () => {
    const { deps, out, err } = setup({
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
    expect(err).toEqual([]);
  });

  it("refuses a silent downgrade but allows an explicitly named channel", async () => {
    const older = setup({
      installedVersion: "0.0.0-dev.200",
      npmViewVersion: async () => "0.0.0-dev.100",
    });
    expect(await runUpdate([], older.deps)).toBe(1);
    expect(older.err.join("\n")).toContain("older");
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

  it("npm view failure and install failure leave clear codes", async () => {
    const view = setup({
      npmViewVersion: async () => {
        throw new Error("offline");
      },
    });
    expect(await runUpdate(["--json"], view.deps)).toBe(1);
    expect(JSON.parse(view.out.join("\n"))).toMatchObject({ ok: false, code: "npm-error" });

    const install = setup({ installGlobal: async () => 1 });
    expect(await runUpdate([], install.deps)).toBe(1);
    expect(install.err.join("\n")).toContain("npm install -g tailory@0.0.0-dev.200 failed");
  });

  it("a verify mismatch fails after installing", async () => {
    const { deps, err } = setup({ verifyInstalled: async () => "0.0.0-dev.999" });
    expect(await runUpdate([], deps)).toBe(1);
    expect(err.join("\n")).toContain("0.0.0-dev.999");
  });

  it("a failed stop changes nothing", async () => {
    const installGlobal = vi.fn(async () => 0);
    const { deps } = setup({ stopRunning: async () => "failed", installGlobal });
    expect(await runUpdate(["--json"], deps)).toBe(1);
    expect(installGlobal).not.toHaveBeenCalled();
  });

  it("a terminal server is left alone with a note, and the update continues", async () => {
    const { deps, out, err } = setup({ stopRunning: async () => "foreground" });
    expect(await runUpdate([], deps)).toBe(0);
    expect(err.join("\n") + out.join("\n")).toContain("running in a terminal");
  });

  it("a failed skill refresh warns but the update stands", async () => {
    const { deps, out } = setup({ skillInstalled: () => true, refreshSkill: async () => false });
    expect(await runUpdate(["--json"], deps)).toBe(0);
    expect(JSON.parse(out.join("\n"))).toMatchObject({
      ok: true,
      updated: true,
      skillRefreshed: false,
    });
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

describe("stubbed npm on PATH", () => {
  it("npm root -g and npm view run through a fake npm executable", async () => {
    const binDir = tempDir("tailory-fake-npm-");
    const globalRoot = path.join(tempDir("tailory-fake-root-"), "node_modules");
    if (process.platform === "win32") {
      writeFileSync(
        path.join(binDir, "npm.cmd"),
        [
          "@echo off",
          'if "%~1"=="root" echo ' + globalRoot,
          'if "%~1"=="view" echo 0.0.0-dev.555',
          "",
        ].join("\r\n"),
        "utf8"
      );
    } else {
      const npm = path.join(binDir, "npm");
      writeFileSync(
        npm,
        `#!/bin/sh\ncase "$1" in\n  root) echo "${globalRoot}" ;;\n  view) echo "0.0.0-dev.555" ;;\nesac\n`
      );
      chmodSync(npm, 0o755);
    }
    const env = {
      ...process.env,
      PATH: `${binDir}${path.delimiter}${process.env.PATH ?? ""}`,
    };
    expect(await npmRootGlobal(env)).toBe(globalRoot);
    expect(await npmViewVersion("dev", env)).toBe("0.0.0-dev.555");
    expect(await npmViewVersion("stable", env)).toBe("0.0.0-dev.555");
  });
});
