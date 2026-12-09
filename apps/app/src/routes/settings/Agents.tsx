import { createMemo, Loading, Show } from "solid-js";

import { AgentSetup, MCP_REVISION, SETUP_GUIDE_URL } from "../../components/AgentSetup";
import { ConnectionCheck } from "../../components/ConnectionCheck";
import { CodeBlock, CopyButton } from "../../components/CopyButton";
import { RowsSkeleton } from "../../components/Skeleton";
import { getAgentConnection, getConnectInfo } from "../../server/connect-functions";

export default function Agents() {
  const info = createMemo(() => getConnectInfo());
  const local = () => {
    const current = info();
    return current.mode === "local" ? current : null;
  };
  const hosted = () => {
    const current = info();
    return current.mode === "server" ? current : null;
  };
  return (
    <>
      <h2 class="settings__title">Agents</h2>
      <Loading fallback={<RowsSkeleton />}>
        <Show when={local()}>
          {(cli) => (
            <section class="settings-block" aria-labelledby="agent-cli">
              <h3 class="settings-block__label" id="agent-cli">
                Command line
              </h3>
              <p class="settings-block__note">
                Agents on this computer, like Claude Code, Codex or Cursor, use Tailory through its
                command line. Tell yours:
              </p>
              <CodeBlock code={cli().prompt} label="Message for your agent" />
            </section>
          )}
        </Show>

        <Show when={hosted()}>
          {(mcp) => (
            <>
              <section class="settings-block" aria-labelledby="mcp-address">
                <h3 class="settings-block__label" id="mcp-address">
                  MCP server
                </h3>
                <div class="address">
                  <code class="address__url" translate="no">
                    {mcp().mcpUrl}
                  </code>
                  <CopyButton text={mcp().mcpUrl} label="Copy the MCP address" />
                </div>
              </section>

              <section class="settings-block" aria-label="Set up your agent">
                <AgentSetup url={mcp().mcpUrl} />
              </section>
            </>
          )}
        </Show>

        <section class="settings-block" aria-label="Connection">
          <ConnectionCheck read={getAgentConnection} />
        </section>

        <p class="settings__foot">
          <a class="settings__guide link" href={SETUP_GUIDE_URL} rel="noreferrer" target="_blank">
            Full setup guide
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M6 3h7v7M13 3 5 11" />
            </svg>
            <span class="visually-hidden"> (opens in a new tab)</span>
          </a>
          <Show when={hosted()}>
            <span>Tailory speaks MCP {MCP_REVISION} only.</span>
          </Show>
        </p>
      </Loading>
    </>
  );
}
