import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { constants, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

test("local checks wait across checkouts while CI and nested scripts can run", {
  timeout: 15000,
}, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "tailory-lock-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const npm = join(dir, "fake-npm.mjs");
  writeFileSync(
    npm,
    `
    import assert from "node:assert/strict";
    assert.deepEqual(process.argv.slice(2), ["run", "test", "--", "two words"]);
    assert.equal(process.env.TAILORY_NO_TEST_LOCK, "1");
    process.exitCode = 7;
  `
  );
  const env = {
    ...process.env,
    TMPDIR: dir,
    TMP: dir,
    TEMP: dir,
    npm_execpath: npm,
    CI: "",
    TAILORY_NO_TEST_LOCK: "",
  };
  const args = ["scripts/check-lock.mjs", "test", "--", "two words"];
  const db = new DatabaseSync(join(dir, `tailory-check-${process.getuid?.() ?? "user"}.sqlite`));
  t.after(() => db.close());
  db.exec("BEGIN IMMEDIATE");
  const child = spawn(process.execPath, args, { env });
  t.after(() => child.kill());
  const done = once(child, "exit");
  const [message] = await once(child.stderr, "data");
  assert.match(message.toString(), /Waiting for another local Tailory check/);
  for (const override of [{ CI: "true" }, { TAILORY_NO_TEST_LOCK: "1" }]) {
    const result = spawnSync(process.execPath, args, {
      env: { ...env, ...override },
      timeout: 4000,
    });
    assert.equal(result.status, 7, result.stderr.toString());
  }
  assert.equal(child.exitCode, null);
  db.exec("ROLLBACK");
  assert.deepEqual(await done, [7, null]);
  db.exec("BEGIN IMMEDIATE");
});

for (const signal of ["SIGTERM", "SIGHUP", "SIGINT"]) {
  test(`${signal} holds the check lock through nested npm worker cleanup`, {
    skip: process.platform === "win32",
    timeout: 15000,
  }, async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "tailory-cancel-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const runner = resolve("scripts/check-lock.mjs");
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({
        scripts: {
          locate: "node -p process.env.npm_execpath",
          outer: 'node "$CHECK_RUNNER" inner',
          inner: "node worker.mjs",
        },
      })
    );
    writeFileSync(
      join(dir, "worker.mjs"),
      `
    import assert from "node:assert/strict";
    import { writeFileSync } from "node:fs";
    import { DatabaseSync } from "node:sqlite";
    process.once("${signal}", () => setTimeout(() => {
      const db = new DatabaseSync(process.env.CHECK_DATABASE);
      assert.throws(() => db.exec("BEGIN IMMEDIATE"), { errcode: 5 });
      db.close();
      writeFileSync("stopped", "yes");
      process.exit(0);
    }, 250));
    process.stdout.write("ready " + process.pid + "\\n");
    setInterval(() => {}, 1000);
  `
    );
    const child = spawn(process.execPath, [runner, "outer"], {
      cwd: dir,
      env: {
        ...process.env,
        TMPDIR: dir,
        CHECK_RUNNER: runner,
        CHECK_DATABASE: join(dir, `tailory-check-${process.getuid()}.sqlite`),
        CI: "",
        TAILORY_NO_TEST_LOCK: "",
        npm_execpath:
          process.env.npm_execpath ??
          execFileSync("npm", ["run", "--silent", "locate"], { cwd: dir, encoding: "utf8" }).trim(),
        npm_config_loglevel: "silent",
      },
    });
    t.after(() => child.kill("SIGKILL"));
    const done = once(child, "exit");
    const [line] = await Promise.race([
      once(child.stdout, "data"),
      done.then(() => assert.fail("worker did not start")),
    ]);
    assert.match(line.toString(), /^ready [1-9]\d*\n$/);
    const pid = Number(line.toString().split(" ")[1]);
    t.after(() => {
      try {
        process.kill(pid, "SIGKILL");
      } catch (error) {
        if (error.code !== "ESRCH") throw error;
      }
    });
    child.kill(signal);
    assert.deepEqual(await done, [128 + constants.signals[signal], null]);
    assert.equal(readFileSync(join(dir, "stopped"), "utf8"), "yes");
  });
}
