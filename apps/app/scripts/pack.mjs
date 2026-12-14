// Builds the app and packs it into apps/app/.pack/tailory-<version>.tgz, the tarball the dev build
// publishes to npm. The smoke test installs it.

import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const appRoot = fileURLToPath(new URL("..", import.meta.url));
const packDir = path.join(appRoot, ".pack");

const npm = (args, stdout) =>
  execFileSync("npm", args, {
    cwd: appRoot,
    encoding: "utf8",
    stdio: ["ignore", stdout, "inherit"],
    shell: process.platform === "win32",
  });

/** Builds and packs the app, and returns the tarball's details. */
export const pack = () => {
  rmSync(packDir, { recursive: true, force: true });
  mkdirSync(packDir, { recursive: true });
  npm(["run", "build"], "inherit");
  // The build already ran; skipping prepack keeps the JSON report alone on stdout.
  const output = npm(["pack", "--json", "--ignore-scripts", "--pack-destination", packDir], "pipe");
  // npm 11 prints an array of reports; npm 12 prints an object keyed by package name.
  const report = JSON.parse(output);
  const [info] = Array.isArray(report) ? report : Object.values(report);
  return {
    file: path.join(packDir, info.filename),
    size: info.size,
    unpackedSize: info.unpackedSize,
    entryCount: info.entryCount,
  };
};
