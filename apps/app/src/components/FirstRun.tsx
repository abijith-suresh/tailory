import { Title } from "@solidjs/meta";
import { createMemo, For, Loading } from "solid-js";
import { getAgentPrompt } from "../server/settings-functions";
import { agentPrompt } from "../shared/agent-prompt";
import { CodeBlock } from "./CopyButton";

/** The board's columns, faint behind the cards, so you can see where applications will land. */
const COLUMNS = ["Drafting", "Applied", "Interviewing", "Closed"] as const;

/**
 * The home screen of a fresh install: no profile and no applications. Two ways in: ask an agent,
 * or import a resume.
 */
export function FirstRun() {
  const prompt = createMemo(() => getAgentPrompt());

  return (
    <div class="first-run">
      <Title>Welcome · Tailory</Title>
      <div class="first-run__board" aria-hidden="true">
        <For each={COLUMNS}>{(column) => <div class="first-run__column">{column}</div>}</For>
      </div>
      <h1 class="first-run__title">Let’s get your resume in</h1>
      <div class="first-run__paths">
        <section class="first-run__card" aria-labelledby="first-run-agent">
          <span class="first-run__mark" aria-hidden="true">
            A
          </span>
          <h2 class="first-run__name" id="first-run-agent">
            Ask your agent
          </h2>
          <p class="first-run__text">
            Paste this into your coding agent. It sets up your profile and tailors each application.
          </p>
          <Loading
            fallback={
              // The same box with typical text in it, unseen, so nothing shifts when the real
              // text lands.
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
        </section>
        <section class="first-run__card" aria-labelledby="first-run-import">
          <span class="first-run__mark" aria-hidden="true">
            B
          </span>
          <h2 class="first-run__name" id="first-run-import">
            Import a resume
          </h2>
          <p class="first-run__text">Tailory reads it in your browser and fills in your profile.</p>
          <a class="first-run__drop" href="/profile?import">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M12 15V4M8 8l4-4 4 4M5 15v3a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-3" />
            </svg>
            <strong>Choose a file</strong>
            <small>PDF, Word or JSON Resume</small>
          </a>
        </section>
      </div>
      <p class="first-run__then">
        Then paste a job posting into your agent and say <q>Tailor my resume for this.</q>
      </p>
    </div>
  );
}
