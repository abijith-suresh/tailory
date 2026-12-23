// Checks the packed app the way users get it: packs it once, or takes --tarball <absolute path>,
// then runs the smoke, launch and global tests on that same file. A failure doesn't stop the
// tests after it, so one run shows everything that is wrong.
//
//   node apps/app/scripts/pack-check.mjs [--tarball <absolute path>]

import { spawnSync } from "node:child_process";
import path from "node:path";

import { findTarball } from "./pack.mjs";

console.log(`Checking the package with ${process.env.npm_config_user_agent ?? process.version}`);
const tarball = findTarball();
const failed = ["smoke.mjs", "launch-smoke.mjs", "global-smoke.mjs"].filter((script) => {
  console.log(`\nRunning ${script} on ${tarball}`);
  const { status } = spawnSync(
    process.execPath,
    [path.join(import.meta.dirname, script), "--tarball", tarball],
    { stdio: "inherit" }
  );
  return status !== 0;
});
if (failed.length > 0) {
  console.error(`Package check failed: ${failed.join(", ")}`);
  process.exitCode = 1;
}
