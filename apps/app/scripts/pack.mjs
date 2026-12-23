// The tarball the smoke tests install: the one passed as --tarball <absolute path>, or a new one.
// A new one is built and packed into apps/app/.pack/tailory-<version>.tgz. The publish workflow
// passes its own tarball, the one it then publishes to npm.

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const appRoot = fileURLToPath(new URL("..", import.meta.url));
const packDir = path.join(appRoot, ".pack");

const npm = (args, stdout) =>
  execFileSync("npm", args, {
    cwd: appRoot,
    encoding: "utf8",
    stdio: ["ignore", stdout, "inherit"],
    shell: process.platform === "win32",
  });

const pack = () => {
  rmSync(packDir, { recursive: true, force: true });
  mkdirSync(packDir, { recursive: true });
  npm(["run", "build"], "inherit");
  // The build already ran; skipping prepack keeps the JSON report alone on stdout.
  const output = npm(["pack", "--json", "--ignore-scripts", "--pack-destination", packDir], "pipe");
  // npm 11 prints an array of reports; npm 12 prints an object keyed by package name.
  const report = JSON.parse(output);
  const [info] = Array.isArray(report) ? report : Object.values(report);
  return path.join(packDir, info.filename);
};

/** The absolute path of the tarball to test. */
export const findTarball = () => {
  const { tarball } = parseArgs({ options: { tarball: { type: "string" } } }).values;
  if (tarball === undefined) return pack();
  // npm runs these scripts in apps/app, so a relative path would point somewhere unexpected.
  if (!path.isAbsolute(tarball) || !existsSync(tarball)) {
    throw new Error(`--tarball needs the absolute path of an existing file, not "${tarball}"`);
  }
  return tarball;
};
