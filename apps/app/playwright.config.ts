import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { defineConfig, devices } from "@playwright/test";

import { dataIn } from "./src/testing/data-home";

// Runs the built app (npm run build first) on a private port and a fresh data
// folder, so a run never touches the user's data folder. Set PLAYWRIGHT_PORT to move it. The
// folder goes in TAILORY_E2E_DATA_HOME for the test workers too, so the agent's `tailory` commands
// reach the same server.
const port = Number(process.env.PLAYWRIGHT_PORT ?? 4473);
const baseURL = `http://127.0.0.1:${port}`;
// Workers load this file again; they inherit the runner's folder instead of making their own.
process.env.TAILORY_E2E_DATA_HOME ??= mkdtempSync(join(tmpdir(), "tailory-e2e-"));
const dataHome = process.env.TAILORY_E2E_DATA_HOME;

const env = Object.fromEntries(
  Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined)
);

const desktop = { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } };
const phone = { ...devices["Pixel 7"], viewport: { width: 390, height: 844 } };

// These test what is saved, sent or moved, not how it looks, so the light runs cover the dark too.
// A test skipped by itself would still start and reset the app for nothing.
const sameInTheDark = [
  "clicks",
  "import",
  "import-swap",
  "job",
  "live",
  "motion",
  "next-step",
  "order",
  "restore",
  "scrollbars",
  "sent",
  "stopped",
].map((name) => `**/${name}.spec.ts`);

export default defineConfig({
  testDir: "e2e",
  reporter: [["list"], ["html", { open: "never" }]],
  // The pages share one database; one worker keeps the runs from stepping on each other.
  workers: 1,
  use: { baseURL, trace: "retain-on-failure" },
  // CI gives each of its four jobs a run of tests in this order, with the same number in each. The
  // light desktop runs take longest, so they stay in the middle, where two jobs share them.
  projects: [
    {
      name: "phone-dark",
      testIgnore: sameInTheDark,
      use: { ...phone, colorScheme: "dark" },
    },
    {
      name: "desktop-dark",
      testIgnore: sameInTheDark,
      use: { ...desktop, colorScheme: "dark" },
    },
    { name: "desktop-light", use: { ...desktop, colorScheme: "light" } },
    { name: "phone-light", use: { ...phone, colorScheme: "light" } },
  ],
  webServer: {
    command: `"${process.execPath}" dist/cli.js server run --port ${port}`,
    env: { ...env, ...dataIn(dataHome) },
    url: baseURL,
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
