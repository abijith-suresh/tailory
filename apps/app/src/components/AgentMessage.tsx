import { createMemo, Loading } from "solid-js";

import { getAgentPrompt } from "../server/settings-functions";
import { agentPrompt } from "../shared/agent-prompt";
import { CodeBlock } from "./CopyButton";

/** The message to paste into a coding agent, so it can use Tailory. */
export function AgentMessage() {
  const prompt = createMemo(() => getAgentPrompt());
  return (
    <Loading
      fallback={
        // The same box with typical text in it, unseen, so nothing shifts when the real text lands.
        <div class="code-block code-block--wait" aria-hidden="true">
          <pre class="code-block__pre">
            <code>{agentPrompt("tailory")}</code>
          </pre>
          <span class="button button--quiet copy-button">Copy</span>
        </div>
      }
    >
      <CodeBlock code={prompt()} label="Message for your agent" />
    </Loading>
  );
}
