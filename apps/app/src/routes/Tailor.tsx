import { Title } from "@solidjs/meta";
import { useParams } from "@solidjs/router";
import { Loading, Show } from "solid-js";

import { LinkButton } from "../components/Button";
import { EmptyState } from "../components/EmptyState";
import { EditorSkeleton } from "../components/Skeleton";
import { TailorEditor } from "../components/tailor/TailorEditor";
import { live } from "../lib/live";
import { getTailorState } from "../server/tailor-functions";

/** Tailor one application in the section editor: /applications/:id/tailor. */
export default function Tailor() {
  const params = useParams<{ id: string }>();
  const [state] = live(() => params.id, getTailorState);
  return (
    <Loading fallback={<EditorSkeleton />}>
      <Show
        when={state()}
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
              <p>It may have been deleted.</p>
            </EmptyState>
          </>
        }
      >
        {(shown) => (
          // A new id is a new editor: nothing from the last application carries over.
          <Show when={shown().application.id} keyed>
            <Title>{`Tailor · ${shown().application.company || "Application"} · Tailory`}</Title>
            <TailorEditor state={shown()} />
          </Show>
        )}
      </Show>
    </Loading>
  );
}
