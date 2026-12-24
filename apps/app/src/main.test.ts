import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { main } from "./main";
import { resolveConfig } from "./server/config";
import { databaseFile, prepareDataDir } from "./server/db";

// `tailory` when it can't open its data. scripts/smoke.mjs covers a start that works.

let home: string;
let env: NodeJS.ProcessEnv;
let dataDir: string;
let printed: string;

beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), "tailory-main-"));
  // macOS takes the data folder from the account's home folder.
  vi.stubEnv("HOME", home);
  env = { XDG_DATA_HOME: home, LOCALAPPDATA: home };
  dataDir = resolveConfig(env).dataDir;
  if (!dataDir.startsWith(home)) throw new Error(`${dataDir} is outside the test folder`);
  printed = "";
  vi.spyOn(process.stderr, "write").mockImplementation((text) => {
    printed += text;
    return true;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  chmodSync(home, 0o700);
  rmSync(home, { recursive: true, force: true });
});

const start = () => main(["--port", "0"], env);

describe("tailory", () => {
  it("names a data file it can't read, and leaves it alone", async () => {
    prepareDataDir(dataDir);
    const content = "not a database ".repeat(500);
    writeFileSync(databaseFile(dataDir), content);
    expect(await start()).toBe(1);
    expect(printed).toContain(`can't read ${databaseFile(dataDir)}`);
    expect(printed).not.toContain("    at ");
    expect(readFileSync(databaseFile(dataDir), "utf8")).toBe(content);
  });

  // Windows has no such mode, and root may write anywhere.
  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "names a data folder it isn't allowed to write to",
    async () => {
      chmodSync(home, 0o500);
      expect(await start()).toBe(1);
      expect(printed).toContain(`isn't allowed to write to ${dataDir}`);
      expect(printed).not.toContain("listen");
    }
  );
});
