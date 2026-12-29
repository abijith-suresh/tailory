import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import {
  cpSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dataIn } from "../src/testing/data-home";
import { type Agent, runCommand } from "./agent";
import { test as base, expect, type Page } from "./test";

export { expect, type Page };

/** An agent on the test's own Tailory. */
export const claude: Agent = {
  call: (name, input) => runCommand("Claude Code", name, input),
  close: async () => {},
};

/** The build id: a version, then a UUID of the build's own. */
const BUILD = /(\d+\.\d+\.\d+[\w.-]*-)[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}/g;
const DIST = join(import.meta.dirname, "../dist");

/** A Tailory of the test's own, on its own data, to write to, stop, start and update. */
export type Tailory = {
  url: string;
  stop: () => Promise<void>;
  /** Starts it again at the same address, from `dist` or the same build. */
  start: (dist?: string) => Promise<void>;
};

export const test = base.extend<{ tailory: Tailory; newerBuild: string }>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright reads what a fixture needs from here
  tailory: async ({}, use) => {
    const home = mkdtempSync(join(tmpdir(), "tailory-e2e-own-"));
    // The commands a test runs go to this one; see runCommand.
    const shared = process.env.TAILORY_E2E_DATA_HOME;
    process.env.TAILORY_E2E_DATA_HOME = home;
    let running: ChildProcess | undefined;
    const tailory: Tailory = {
      url: "",
      stop: async () => {
        if (!running) return;
        running.kill("SIGTERM");
        await once(running, "exit");
        running = undefined;
      },
      start: async (dist = DIST) => {
        const port = tailory.url ? new URL(tailory.url).port : "0";
        const server = spawn(
          process.execPath,
          [join(dist, "cli.js"), "server", "run", "--port", port],
          {
            stdio: ["ignore", "pipe", "inherit"],
            env: { ...process.env, ...dataIn(home) },
          }
        );
        running = server;
        let said = "";
        await new Promise<void>((ready, failed) => {
          server.once("exit", () => failed(new Error(`Tailory didn't start: ${said}`)));
          server.stdout.on("data", (text) => {
            said += text;
            if (said.endsWith("\n")) ready();
          });
        });
        tailory.url = JSON.parse(said).data.url;
      },
    };
    await tailory.start();
    await use(tailory);
    await tailory.stop();
    process.env.TAILORY_E2E_DATA_HOME = shared;
    rmSync(home, { recursive: true, force: true });
  },
  baseURL: ({ tailory }, use) => use(tailory.url),

  /** The same app as an update brings it: another build, and no file of the old one's names. */
  // biome-ignore lint/correctness/noEmptyPattern: Playwright reads what a fixture needs from here
  newerBuild: async ({}, use) => {
    const dist = mkdtempSync(join(tmpdir(), "tailory-e2e-newer-"));
    cpSync(DIST, dist, { recursive: true });
    // The files are modules because the package they came from says so.
    writeFileSync(join(dist, "package.json"), JSON.stringify({ type: "module" }));
    const assets = readdirSync(join(dist, "client/assets"));
    const rename = (text: string) =>
      assets.reduce((all, name) => all.replaceAll(name, `newer-${name}`), text);
    for (const entry of readdirSync(dist, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile() || !/\.(m?js|css|json)$/.test(entry.name)) continue;
      const file = join(entry.parentPath, entry.name);
      const text = readFileSync(file, "utf8");
      writeFileSync(file, rename(text).replace(BUILD, "$1newer"));
    }
    for (const name of assets) {
      renameSync(join(dist, "client/assets", name), join(dist, "client/assets", `newer-${name}`));
    }
    await use(dist);
    rmSync(dist, { recursive: true, force: true });
  },
});
