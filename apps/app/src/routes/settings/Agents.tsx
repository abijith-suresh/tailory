import { createMemo, Loading } from "solid-js";

import { CodeBlock } from "../../components/CopyButton";
import { RowsSkeleton } from "../../components/Skeleton";
import { getAgentPrompt } from "../../server/settings-functions";

export default function Agents() {
  const prompt = createMemo(() => getAgentPrompt());
  return (
    <>
      <h2 class="settings__title">Agents</h2>
      <section class="settings-block" aria-labelledby="agent-cli">
        <h3 class="settings-block__label" id="agent-cli">
          Command line
        </h3>
        <p class="settings-block__note">
          Agents on this computer, like Claude Code, Codex or Cursor, use Tailory through its
          command line. Tell yours:
        </p>
        <Loading fallback={<RowsSkeleton />}>
          <CodeBlock code={prompt()} label="Message for your agent" />
        </Loading>
      </section>
    </>
  );
}
