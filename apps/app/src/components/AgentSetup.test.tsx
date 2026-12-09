import { describe, expect, it, vi } from "vitest";

vi.mock("@solidjs/router", () => ({
  useSearchParams: () => [{ client: "codex" }, vi.fn()],
}));

import { AgentSetup, agentClients, MCP_REVISION } from "./AgentSetup";
import { connectedText } from "./ConnectionCheck";
import { renderHtml } from "./render.testing";

const HOSTED = "https://tailory.example.com/mcp";

const code = (id: string) => agentClients(HOSTED).find((client) => client.id === id)?.code;

describe("agentClients", () => {
  it("keeps each client's verified snippet, with this server's address", () => {
    expect(code("claude-code")).toBe(`claude mcp add --transport http tailory ${HOSTED}`);
    expect(code("codex")).toBe(`[mcp_servers.tailory]\nurl = "${HOSTED}"`);
    expect(JSON.parse(code("cursor") ?? "")).toEqual({
      mcpServers: { tailory: { url: HOSTED } },
    });
    expect(JSON.parse(code("vscode") ?? "")).toEqual({
      mcpServers: { tailory: { type: "http", url: HOSTED } },
    });
    expect(code("claude-ai")).toBe(HOSTED);
    expect(code("chatgpt")).toBe(HOSTED);
  });

  it("lists every client, Claude.ai and ChatGPT included", () => {
    expect(agentClients(HOSTED).map((client) => client.name)).toEqual([
      "Claude Code",
      "Codex",
      "Cursor",
      "VS Code",
      "Claude.ai",
      "ChatGPT",
    ]);
  });

  it("includes the sign-in step", () => {
    const doc = renderHtml(() => <AgentSetup url={HOSTED} />);
    expect(doc.body.textContent).toContain("codex mcp login tailory");
  });

  it("opens on the client the address names", () => {
    const doc = renderHtml(() => <AgentSetup url={HOSTED} />);
    expect(doc.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe("Codex");
  });

  it("speaks one MCP revision", () => {
    expect(MCP_REVISION).toBe("2026-07-28");
  });
});

describe("connectedText", () => {
  const now = Date.parse("2026-11-28T12:00:00Z");
  it("names the client and when it last called", () => {
    expect(
      connectedText(
        { client: "Claude Code", tool: "get_profile", calledAt: "2026-11-28T11:58:00Z" },
        now
      )
    ).toBe("Connected: Claude Code, 2 minutes ago");
    expect(
      connectedText({ client: null, tool: "get_profile", calledAt: "2026-11-28T11:59:50Z" }, now)
    ).toBe("Connected, just now");
  });
});
