// A stand-in for a background Tailory, for src/server/ui.test.ts: it takes the data folder's lock,
// announces itself in server.json and answers /presence and /stop the way the real one does,
// without opening a database. `tailory ui` starts it in the data folder; FAKE_TAILORY picks how
// it behaves: serve (default), foreground, fail, or hang.

import { closeSync, openSync, unlinkSync, writeFileSync, writeSync } from "node:fs";
import { createServer } from "node:http";
import { hostname } from "node:os";
import path from "node:path";

const dataDir = process.cwd();
const behaviour = process.env.FAKE_TAILORY ?? "serve";
const lockPath = path.join(dataDir, "tailory.lock");
const serverPath = path.join(dataDir, "server.json");
const key = "fake-key";

// Never outlive the test run.
setTimeout(() => process.exit(0), 30_000);

if (behaviour === "fail") {
  console.error("Port 4413 is already in use. Pick another with --port.");
  process.exit(1);
}

const fd = openSync(lockPath, "wx");
writeSync(fd, JSON.stringify({ pid: process.pid, hostname: hostname(), startedAt: "" }));
closeSync(fd);
process.on("exit", () => {
  try {
    unlinkSync(lockPath);
  } catch {}
});

if (behaviour !== "hang") {
  const server = createServer((req, res) => {
    if (req.url === "/presence") return res.writeHead(204).end();
    if (req.url === "/stop" && req.headers["x-tailory-key"] === key) {
      res.once("finish", () => {
        unlinkSync(serverPath);
        setTimeout(() => process.exit(0), 200);
      });
      return res.writeHead(202).end("Stopping\n");
    }
    res.writeHead(404).end();
  });
  server.listen(0, "127.0.0.1", () => {
    const url = `http://127.0.0.1:${server.address().port}`;
    const background = behaviour !== "foreground";
    writeFileSync(
      serverPath,
      JSON.stringify({ pid: process.pid, hostname: hostname(), url, key, background })
    );
    console.log(`Tailory is running at ${url}`);
  });
}
