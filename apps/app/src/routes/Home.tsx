import { Title } from "@solidjs/meta";
import { Loading, Show } from "solid-js";
import { LinkButton } from "../components/Button";
import { Board } from "../components/board/Board";
import { EmptyState } from "../components/EmptyState";
import { FirstRun } from "../components/FirstRun";
import { NewApplication } from "../components/NewApplication";
import { BoardSkeleton } from "../components/Skeleton";
import { live } from "../lib/live";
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
              <div class="page-head">
                <h1 class="page-title">Applications</h1>
                <NewApplication />
              </div>
              <EmptyState
                title="No applications yet"
                actions={
                  <LinkButton variant="primary" href="/settings/agents">
                    Set up your agent
                  </LinkButton>
                }
              >
                <p>
                  Ask your agent to tailor your resume for a job and the application shows up here,
                  with its status and the resume it will send.
                </p>
              </EmptyState>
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
      <div class="board-head">
        <h1 class="page-title">Applications</h1>
      </div>
      <BoardSkeleton />
    </>
  );
}
