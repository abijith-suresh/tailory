import { describe, expect, it } from "vitest";

import { resolveConfig } from "./config";
import { agentPrompt, connectInfo, localCommand } from "./connect";

const server = resolveConfig({
  TAILORY_MODE: "server",
  TAILORY_AUTH_SECRET: "x".repeat(32),
  TAILORY_PUBLIC_URL: "https://tailory.example.com/",
  TAILORY_AUTH_EMAIL_PASSWORD: "true",
});

describe("connectInfo", () => {
  it("points agents at the command line in local mode", () => {
    expect(connectInfo(resolveConfig({}), {}, "1.2.3")).toEqual({
      mode: "local",
      command: "tailory",
      prompt: agentPrompt("tailory"),
    });
    expect(agentPrompt("tailory")).toContain("`tailory help`");
  });

  it("is the public URL plus /mcp in server mode", () => {
    expect(connectInfo(server, {}, "1.2.3")).toEqual({
      mode: "server",
      mcpUrl: "https://tailory.example.com/mcp",
    });
  });
});

describe("localCommand", () => {
  it("pins the running version when npx started Tailory", () => {
    expect(localCommand({ npm_command: "exec" }, "0.0.0-dev.1")).toBe("npx tailory@0.0.0-dev.1");
  });

  it("is plain tailory for an installed copy or a dev build", () => {
    expect(localCommand({}, "1.2.3")).toBe("tailory");
    expect(localCommand({ npm_command: "exec" }, "0.0.0")).toBe("tailory");
  });
});
