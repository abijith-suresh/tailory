import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
