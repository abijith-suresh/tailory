import { createSignal, Show } from "solid-js";

import { fullTime } from "../lib/applications";
import type { ExportSummary } from "../lib/restore";
import { plural } from "../lib/review";
import { Button } from "./Button";
import { Dialog } from "./Dialog";

/** A replacement of everything, to ask about before it happens. */
export type Replacement = {
  title: string;
  /** The button's label. */
  action: string;
  summary: ExportSummary;
  /** What the summary's time is of: "Exported". */
  timed: string;
  /** Does it. Resolves once it's done, or throws with what went wrong. */
  run: () => Promise<void>;
};

/** What is about to replace everything here, and the question whether to. */
export function RestoreDialog(props: {
  open: boolean;
  replacement: Replacement | null;
  onClose: () => void;
}) {
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal("");

  const close = () => {
    if (busy()) return;
    setError("");
    props.onClose();
  };

  const confirm = async () => {
    if (busy()) return;
    setBusy(true);
    setError("");
    try {
      await props.replacement?.run();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={props.open}
      onClose={close}
      title={props.replacement?.title ?? ""}
      size="small"
      busy={busy()}
      footer={
        <>
          <Button onClick={close} disabled={busy()}>
            Cancel
          </Button>
          <Button variant="primary" busy={busy()} onClick={() => void confirm()}>
            {props.replacement?.action}
          </Button>
        </>
      }
    >
      <Show when={props.replacement}>
        {(replacement) => (
          <dl class="export-summary">
            <dt>Name</dt>
            <dd>{replacement().summary.name || "None"}</dd>
            <dt>Profile entries</dt>
            <dd>{replacement().summary.entries}</dd>
            <dt>Applications</dt>
            <dd>{replacement().summary.applications}</dd>
            <dt>Waiting for review</dt>
            <dd>
              {replacement().summary.waiting
                ? plural(replacement().summary.waiting, "change")
                : "None"}
            </dd>
            <dt>{replacement().timed}</dt>
            <dd>{fullTime(replacement().summary.exportedAt)}</dd>
          </dl>
        )}
      </Show>
      <p class="confirm-dialog__text">This replaces everything here. You can undo it afterwards.</p>
      <p class="form-error" role="alert">
        {error()}
      </p>
    </Dialog>
  );
}
