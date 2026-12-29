import { createEffect, createSignal, untrack } from "solid-js";

import { dayIn, stepVersion } from "../../lib/applications";
import { createSeen } from "../../lib/seen";
import { UNREACHABLE } from "../../lib/toast";
import { changeApplication } from "../../server/functions";
import type { ApplicationRow, EditOutcome } from "../../server/pages";
import { Button } from "../Button";
import { ConflictDialog, createConflict } from "../ConflictDialog";
import { Dialog } from "../Dialog";
import { Field } from "../Field";

const FIELDS = ["nextStep", "nextStepAt"] as const;
type FieldName = (typeof FIELDS)[number];
type Texts = Record<FieldName, string>;

const fieldId = (name: FieldName) => `step-${name}`;
const isField = (name: string | undefined): name is FieldName => FIELDS.includes(name as FieldName);

const NONE: Texts = { nextStep: "", nextStepAt: "" };

/** What the person is doing to a next step. */
export type StepTask = "edit" | "clear";

/** "Next step set": what an edit of the next step did, for a toast. */
export const stepSaid = (had: boolean, has: boolean) =>
  `Next step ${!has ? "cleared" : had ? "changed" : "set"}`;

/**
 * The next step of an application, from its page and its card: a dialog to set or change it, and
 * clearing, which asks only when someone else changed it meanwhile. Each is one write that
 * `onSaved` can offer to undo.
 */
export function EditNextStep(props: {
  /** What to do. Clearing starts at once. */
  task: StepTask | null;
  /** Read when it starts. */
  application: Pick<ApplicationRow, "id" | "nextStep">;
  onClose: () => void;
  onSaved: (outcome: EditOutcome) => void;
  /** Clearing went wrong, with nothing on screen to say so. */
  onError: (message: string) => void;
}) {
  const [pending, setPending] = createSignal(false);
  const [error, setError] = createSignal("");
  const [fieldError, setFieldError] = createSignal<{ name: FieldName; message: string }>();
  const errorFor = (name: FieldName) =>
    fieldError()?.name === name ? fieldError()?.message : undefined;
  const clearErrors = () => {
    setError("");
    setFieldError(undefined);
  };

  let was = untrack(() => props.application.nextStep);
  const seen = createSeen();
  const inputOf = (name: FieldName) =>
    document.getElementById(fieldId(name)) as HTMLInputElement | null;

  // Put aside, the question goes back to the form, and Save asks it again. Clearing has no form.
  const question = createConflict();
  const conflict = {
    ...question,
    putAside: () => {
      question.settle();
      if (props.task === "clear") props.onClose();
    },
  };

  const send = async (texts: Texts) => {
    const task = props.task;
    setPending(true);
    clearErrors();
    const result = await changeApplication(props.application.id, {
      type: "next-step",
      ...texts,
      seen: seen.of("step", stepVersion(was)),
    }).catch(() => ({ ok: false as const, error: UNREACHABLE, field: undefined }));
    setPending(false);
    if (result.ok) {
      props.onClose();
      props.onSaved(result.value);
    } else if ("conflict" in result && result.conflict) question.ask(result.conflict);
    else if (task === "clear") {
      props.onClose();
      props.onError(result.error);
    } else if (isField(result.field)) {
      setFieldError({ name: result.field, message: result.error });
      inputOf(result.field)?.focus();
    } else setError(result.error);
  };

  const save = () => {
    const texts = {
      nextStep: inputOf("nextStep")?.value.trim() ?? "",
      // The browser itself refuses to submit a day that is half typed.
      nextStepAt: inputOf("nextStepAt")?.value ?? "",
    };
    if (texts.nextStep === (was?.text ?? "") && texts.nextStepAt === dayIn(was?.at ?? null)) {
      return props.onClose();
    }
    void send(texts);
  };

  createEffect(
    () => props.task,
    (task) => {
      if (!task) return;
      was = props.application.nextStep;
      seen.clear();
      clearErrors();
      if (task === "clear") return void send(NONE);
      const [text, day] = FIELDS.map(inputOf);
      if (text) text.value = was?.text ?? "";
      if (day) day.value = dayIn(was?.at ?? null);
    }
  );

  const settle = (keep: "yours" | "theirs") => {
    const now = question.settle()?.clashes[0]?.now ?? "";
    if (keep === "theirs") return props.onClose();
    seen.settle("step", now);
    if (props.task === "clear") void send(NONE);
    else save();
  };

  const field = (name: FieldName, label: string) => ({
    id: fieldId(name),
    name,
    label,
    autocomplete: "off" as const,
    error: errorFor(name),
    onInput: () => {
      if (fieldError()?.name === name) setFieldError(undefined);
    },
  });

  return (
    <>
      <Dialog
        open={props.task === "edit"}
        onClose={props.onClose}
        title="Next step"
        size="small"
        busy={pending()}
        onSubmit={save}
        footer={
          <>
            <Button disabled={pending()} onClick={props.onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" busy={pending()}>
              Save
            </Button>
          </>
        }
      >
        <Field {...field("nextStep", "What")} placeholder="Interview" />
        <Field {...field("nextStepAt", "Day")} type="date" optional />
        <p class="form-error" role="alert">
          {error()}
        </p>
      </Dialog>
      <ConflictDialog conflict={conflict} onSettle={settle} />
    </>
  );
}
