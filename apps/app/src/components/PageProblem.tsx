import { Title } from "@solidjs/meta";
import { useLocation } from "@solidjs/router";
import { createEffect, onSettled, Show } from "solid-js";

import { check, stopped } from "../lib/live";
import { Button } from "./Button";
import { Notice } from "./Notice";

/**
 * In place of a page that can't be shown. When that is because the server isn't running, the page
 * opens by itself once it is back; the toaster says how to start it.
 */
export function PageProblem(props: { error: unknown; retry: () => void }) {
  onSettled(() => {
    console.error(props.error);
    // The error alone doesn't say whether the server is there.
    void check();
  });
  const location = useLocation();
  createEffect(
    () => ({ start: stopped(), path: location.pathname }),
    (now, before) => {
      if (before && ((before.start && !now.start) || before.path !== now.path)) props.retry();
    }
  );
  return (
    <>
      <Title>Tailory</Title>
      <Show
        when={stopped()}
        fallback={
          <Notice
            title="Something went wrong"
            action={
              <Button variant="primary" onClick={() => window.location.reload()}>
                Reload
              </Button>
            }
          />
        }
      >
        <Notice title="This page couldn’t open" text="It opens when Tailory is running again." />
      </Show>
    </>
  );
}
