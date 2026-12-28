import { Title } from "@solidjs/meta";
import { Loading, Show } from "solid-js";
import { Bar } from "../components/Bar";
import { LinkButton } from "../components/Button";
import { Board } from "../components/board/Board";
import { EmptyState } from "../components/EmptyState";
import { FirstRun } from "../components/FirstRun";
import { NewApplication } from "../components/NewApplication";
import { BoardSkeleton, SearchSkeleton } from "../components/Skeleton";
import { live } from "../lib/live";
import { arrive } from "../lib/motion";
import { getBoard } from "../server/functions";
import { isFirstRun } from "../server/settings-functions";

/** A fresh install (no profile, no applications) gets the first-run screen instead. */
export default function Home() {
  const [firstRun] = live(() => "", isFirstRun);
  return (
    <Loading fallback={<BoardLoading />}>
      <Show when={!firstRun()} fallback={<FirstRun />}>
        <Applications />
      </Show>
    </Loading>
  );
}

function Applications() {
  const [board] = live(() => "", getBoard);

  return (
    <>
      <Title>Applications · Tailory</Title>
      <Loading fallback={<BoardLoading />}>
        <Show
          when={board().rows.length > 0}
          fallback={
            <>
              <Bar title="Applications" level={1}>
                <NewApplication />
              </Bar>
              <div ref={arrive} class="pane-body">
                <Show
                  when={board().profileWaits}
                  fallback={
                    <EmptyState
                      title="No applications yet"
                      actions={<LinkButton href="/settings/agents">Set up your agent</LinkButton>}
                    >
                      <p>Ask your agent to tailor your resume for a job, or add one yourself.</p>
                    </EmptyState>
                  }
                >
                  <EmptyState
                    title="No applications yet"
                    actions={<LinkButton href="/profile">Review your profile</LinkButton>}
                  >
                    <p>An agent’s changes to your profile are waiting for review.</p>
                  </EmptyState>
                </Show>
              </div>
            </>
          }
        >
          <Board rows={board().rows} />
        </Show>
      </Loading>
    </>
  );
}

function BoardLoading() {
  return (
    <>
      <Bar title="Applications" level={1} below={<SearchSkeleton />} />
      <BoardSkeleton />
    </>
  );
}
