import { describe, expect, it, vi } from "vitest";

import middleware from "./middleware";

const [loopbackOnly] = middleware;

const run = (url: string, headers: Record<string, string>) => {
  const next = vi.fn(async () => new Response("page"));
  const event = { request: new Request(url, { headers }) } as Parameters<typeof loopbackOnly>[0];
  return { response: loopbackOnly(event, next), next };
};

describe("loopback middleware", () => {
  it("passes loopback requests through", async () => {
    const { response, next } = run("http://127.0.0.1:4413/", { host: "127.0.0.1:4413" });
    expect((await response).status).toBe(200);
    expect(next).toHaveBeenCalledOnce();
  });

  it("answers 403 for a foreign Host or Origin", async () => {
    const foreignHost = run("http://evil.example/", { host: "evil.example" });
    expect((await foreignHost.response).status).toBe(403);
    expect(foreignHost.next).not.toHaveBeenCalled();

    const foreignOrigin = run("http://localhost/", {
      host: "localhost:4413",
      origin: "http://evil.example",
    });
    expect((await foreignOrigin.response).status).toBe(403);
  });
});

describe("presence middleware", () => {
  const [, presence] = middleware;
  const call = (url: string) => {
    const next = vi.fn(async () => new Response("page"));
    const event = { request: new Request(url, { method: "POST" }) } as Parameters<
      typeof loopbackOnly
    >[0];
    return { response: presence(event, next), next };
  };

  it("answers an open tab checking in, and passes everything else on", async () => {
    const ping = call("http://127.0.0.1:4413/presence");
    expect((await ping.response).status).toBe(204);
    expect(ping.next).not.toHaveBeenCalled();

    const page = call("http://127.0.0.1:4413/presence/elsewhere");
    expect((await page.response).status).toBe(200);
  });
});
