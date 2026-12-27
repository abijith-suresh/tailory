import { createSignal, For, flush, Show } from "solid-js";

import { textField } from "../lib/focus";
import { conflictTitle, sentence } from "../lib/review";
import { dismissToast, isShown, toast } from "../lib/toast";
import type { Conflict } from "../server/conflicts";
import { Button } from "./Button";
import { Dialog } from "./Dialog";

/**
 * The question that stands in the way of a save: which version of what both changed to keep. It
 * can be put aside, and then a toast brings it back; nothing is saved until it is answered.
 */
export const createConflict = <C extends Conflict>() => {
  type Asked = { conflict: C; aside: boolean };
  // Solid applies signal writes at its next flush, so what is asked is kept beside it to read.
  let current: Asked | null = null;
  const [asked, setAsked] = createSignal<Asked | null>(null);
  const set = (next: Asked | null) => {
    current = next;
    setAsked(next);
  };
  let note: number | undefined;

  const open = () => {
    if (current) set({ ...current, aside: false });
  };
  /** Says again that the question waits, once the toast that said so is gone. */
  const remind = () => {
    if (!current?.aside || (note !== undefined && isShown(note))) return;
    note = toast(`${conflictTitle(current.conflict)}. What you wrote isn’t saved.`, {
      tone: "error",
      action: { label: "Choose", run: open },
    });
  };
  return {
    asked,
    open,
    remind,
    /** Asks, or brings a question that is put aside up to date. */
    ask(conflict: C) {
      set({ conflict, aside: current?.aside ?? false });
      remind();
    },
    putAside() {
      if (current) set({ ...current, aside: true });
      remind();
    },
    /** It is answered: what was asked. */
    settle(): C | null {
      const conflict = current?.conflict ?? null;
      set(null);
      if (note !== undefined) dismissToast(note);
      return conflict;
    },
  };
};

/** One side of a conflict, as the change popover shows a side of a change. */
function Version(props: { label: string; text: string | null }) {
  return (
    <div class="change-pop__was">
      <span class="change-pop__was-label">{props.label}</span>
      {props.text || "Nothing"}
    </div>
  );
}

export function ConflictDialog(props: {
  conflict: ReturnType<typeof createConflict<Conflict>>;
  onSettle: (keep: "yours" | "theirs") => void;
}) {
  const conflict = () => props.conflict.asked()?.conflict;
  const title = () => {
    const now = conflict();
    return now ? conflictTitle(now) : "";
  };
  const useTheirs = () => {
    props.onSettle("theirs");
    flush();
    // The dialog gave focus back to the field, which has their text now: go on after it.
    const field = textField();
    const end = field?.value.length ?? 0;
    // Not every field has a caret to put somewhere: one for an email address doesn't.
    if (field && field.selectionStart !== null) field.setSelectionRange(end, end);
  };
  return (
    <Dialog
      open={props.conflict.asked()?.aside === false}
      onClose={() => props.conflict.putAside()}
      title={title()}
      size="small"
      footer={
        <>
          <Button onClick={useTheirs}>Use theirs</Button>
          <Button variant="primary" onClick={() => props.onSettle("yours")}>
            Use yours
          </Button>
        </>
      }
    >
      <For each={conflict()?.clashes ?? []}>
        {(clash) => (
          <section class="clash">
            <Show when={(conflict()?.clashes.length ?? 0) > 1}>
              <h3 class="clash__name">{sentence(clash.name)}</h3>
            </Show>
            <Version label="Yours" text={clash.yours} />
            <Version label="Theirs" text={clash.theirs} />
          </section>
        )}
      </For>
    </Dialog>
  );
}
