import { Title } from "@solidjs/meta";
import { useParams } from "@solidjs/router";
import { Loading, Show } from "solid-js";

import { Missing } from "../components/Missing";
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
        fallback={<Missing title="Application not found" reason="It may have been deleted." />}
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
