import { Title } from "@solidjs/meta";
import { useParams } from "@solidjs/router";
import { createMemo, Loading, Show } from "solid-js";

import { LinkButton } from "../components/Button";
import { EmptyState } from "../components/EmptyState";
import { EditorSkeleton } from "../components/Skeleton";
import { TailorEditor } from "../components/tailor/TailorEditor";
import { getTailorState } from "../server/tailor-functions";

/** Tailor one application in the section editor: /applications/:id/tailor. */
export default function Tailor() {
  const params = useParams<{ id: string }>();
  const state = createMemo(() => getTailorState(params.id));
  return (
    <Loading fallback={<EditorSkeleton />}>
      <Show
        when={state()}
        keyed
        fallback={
          <>
            <Title>Not found · Tailory</Title>
            <div class="page-head">
              <h1 class="page-title">Application not found</h1>
            </div>
            <EmptyState
              title="This application isn’t here"
              actions={
                <LinkButton variant="primary" href="/">
                  Go to applications
                </LinkButton>
              }
            >
              <p>It may have been deleted, or it belongs to another account.</p>
            </EmptyState>
          </>
        }
      >
        {(initial) => (
          <>
            <Title>{`Tailor · ${initial.application.company || "Application"} · Tailory`}</Title>
            <TailorEditor initial={initial} />
          </>
        )}
      </Show>
    </Loading>
  );
}
