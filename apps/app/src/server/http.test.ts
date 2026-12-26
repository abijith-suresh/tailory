import type { ServerResponse } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { expect, it, onTestFinished, vi } from "vitest";

import { startTestServer, works } from "./testing/server";

// Stopping: the requests under way finish first, within a limit. A page that answers when the
// test says so stands for a save.

const start = async (stopLimitMs?: number) => {
  const saves: ServerResponse[] = [];
  const server = await startTestServer({
    app: async (_req, res) => void saves.push(res),
    stopLimitMs,
  });
  onTestFinished(() => server.close());
  const save = fetch(`${server.url}/save`).then((response) => response.text());
  save.catch(() => {});
  await vi.waitFor(() => expect(saves).toHaveLength(1));
  return { server, save, finish: () => saves[0]?.end("saved") };
};

it("finishes a save before it stops, and takes no new work meanwhile", async () => {
  const { server, save, finish } = await start();
  const stopped = works("server stop");
  await vi.waitFor(async () => expect((await fetch(`${server.url}/favicon.svg`)).status).toBe(503));
  expect(server.db.isOpen).toBe(true);

  finish();
  expect(await save).toBe("saved");
  expect(await stopped).toEqual({ stopped: true });
  expect(server.db.isOpen).toBe(false);
});

it("stops in the end when a request never finishes, and says so", async () => {
  const { server, save } = await start(200);
  expect(await works("server stop")).toEqual({ stopped: true, cutOff: 1 });
  await expect(save).rejects.toThrow();
  expect(server.db.isOpen).toBe(false);
});

it("stops once nothing has used it for a while, and not before", async () => {
  const server = await startTestServer({ idleMs: 900 });
  onTestFinished(() => server.close());
  for (let count = 0; count < 6; count++) {
    expect(await works("ui", { print: true })).toEqual({ url: server.url });
    await delay(200);
  }
  expect(server.db.isOpen).toBe(true);
  await vi.waitFor(() => expect(server.db.isOpen).toBe(false), 3_000);
  expect(await works("server stop")).toEqual({ stopped: false });
  expect(await works("server status")).toMatchObject({ running: false });
});
