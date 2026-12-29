import { createEffect, createSignal, flush, Show, untrack } from "solid-js";

import { dayIn, today } from "../../lib/applications";
import { withHttps } from "../../lib/link-site";
import { createSeen } from "../../lib/seen";
import { UNREACHABLE } from "../../lib/toast";
import { changeApplication } from "../../server/functions";
import type { ApplicationRow, EditOutcome } from "../../server/pages";
import { Button } from "../Button";
import { ConflictDialog, createConflict } from "../ConflictDialog";
import { Dialog } from "../Dialog";
import { Field } from "../Field";
import { BOARD_STATUS_LABELS } from "../StatusTag";

const FIELDS = ["company", "role", "postingUrl", "appliedAt", "closedAt"] as const;
type FieldName = (typeof FIELDS)[number];

const fieldId = (name: FieldName) => `details-${name}`;
const isField = (name: string | undefined): name is FieldName => FIELDS.includes(name as FieldName);

type Details = Pick<ApplicationRow, "id" | "status" | FieldName>;

/** The details as their fields show them. */
const textsOf = (details: Details): Record<FieldName, string> => ({
  company: details.company,
  role: details.role,
  postingUrl: details.postingUrl ?? "",
  appliedAt: dayIn(details.appliedAt),
  closedAt: dayIn(details.closedAt),
});

/**
 * "Edit details", from an application's page and its card: the job's name and link, and the dates
 * its status has. Only what was changed is saved, in one write that `onSaved` can offer to undo.
 */
export function EditDetails(props: {
  open: boolean;
  /** Read when it opens. */
  details: Details;
  onClose: () => void;
  /** Given what the job is called and links to now as well; an outcome has the dates. */
  onSaved: (outcome: EditOutcome, job: Pick<Details, "company" | "role" | "postingUrl">) => void;
}) {
  const [pending, setPending] = createSignal(false);
  const [error, setError] = createSignal("");
  // A server error that names a field shows on that field instead.
  const [fieldError, setFieldError] = createSignal<{
    name: FieldName;
    message: string;
  }>();
  /** The dates that saving clears. */
  const [cleared, setCleared] = createSignal<readonly FieldName[]>([]);
  const errorFor = (name: FieldName) =>
    fieldError()?.name === name ? fieldError()?.message : undefined;

  // The fields hold their own text: a date that is half typed reads as none, and writing that back
  // would wipe it.
  let was = untrack(() => textsOf(props.details));
  const seen = createSeen();
  const inputOf = (name: FieldName) =>
    document.getElementById(fieldId(name)) as HTMLInputElement | null;

  const write = (name: FieldName, text: string) => {
    const input = inputOf(name);
    if (input) input.value = text;
  };

  const clearErrors = () => {
    setError("");
    setFieldError(undefined);
  };
  createEffect(
    () => props.open,
    (open) => {
      if (!open) return;
      was = textsOf(props.details);
      seen.clear();
      for (const name of FIELDS) write(name, was[name]);
      clearErrors();
      setCleared([]);
    }
  );

  const onInput = (event: InputEvent & { currentTarget: HTMLInputElement }) => {
    const { name, value, validity } = event.currentTarget;
    if (!isField(name)) return;
    if (fieldError()?.name === name) setFieldError(undefined);
    const clears = event.currentTarget.type === "date" && !value && !validity.badInput;
    const others = cleared().filter((other) => other !== name);
    setCleared(clears && was[name] ? [...others, name] : others);
  };
  const clearing = (name: FieldName) =>
    cleared().includes(name)
      ? `This clears the date. The application stays in ${BOARD_STATUS_LABELS[props.details.status]}.`
      : undefined;

  // Put aside, the question goes back to the form, and Save asks it again.
  const question = createConflict();
  const conflict = { ...question, putAside: () => void question.settle() };

  const save = async () => {
    const changed = FIELDS.flatMap((name) => {
      const text = inputOf(name)?.value.trim();
      return text === undefined || text === was[name] ? [] : [[name, text] as const];
    });
    if (changed.length === 0) return props.onClose();
    setPending(true);
    clearErrors();
    const result = await changeApplication(props.details.id, {
      type: "details",
      ...Object.fromEntries(changed),
      seen: Object.fromEntries(changed.map(([name]) => [name, seen.of(name, was[name])])),
      today: today(),
    }).catch(() => ({ ok: false as const, error: UNREACHABLE, field: undefined }));
    setPending(false);
    if (result.ok) {
      props.onClose();
      const { company, role, postingUrl } = { ...was, ...Object.fromEntries(changed) };
      props.onSaved(result.value, { company, role, postingUrl: postingUrl || null });
    } else if ("conflict" in result && result.conflict) question.ask(result.conflict);
    else if (isField(result.field)) {
      setFieldError({ name: result.field, message: result.error });
      inputOf(result.field)?.focus();
    } else setError(result.error);
  };

  const settle = (keep: "yours" | "theirs") => {
    for (const { field, now = "" } of question.settle()?.clashes ?? []) {
      if (!isField(field)) continue;
      seen.settle(field, now);
      if (keep === "yours") continue;
      was = { ...was, [field]: now };
      write(field, now);
    }
    flush();
    void save();
  };

  const field = (name: FieldName, label: string) => ({
    id: fieldId(name),
    name,
    label,
    autocomplete: "off" as const,
    onInput,
  });

  return (
    <>
      <Dialog
        open={props.open}
        onClose={props.onClose}
        title="Edit details"
        size="small"
        busy={pending()}
        onSubmit={() => void save()}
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
        <Field {...field("company", "Company")} required error={errorFor("company")} />
        <Field {...field("role", "Role")} required error={errorFor("role")} />
        <Field
          {...field("postingUrl", "Posting link")}
          type="url"
          inputmode="url"
          spellcheck={false}
          autocapitalize="off"
          optional
          placeholder="https://"
          error={errorFor("postingUrl")}
          onChange={(event) => {
            event.currentTarget.value = withHttps(event.currentTarget.value);
          }}
        />
        <Show when={props.details.status !== "drafting"}>
          <div class="form-row">
            <Field
              {...field("appliedAt", "Applied")}
              type="date"
              error={errorFor("appliedAt")}
              hint={clearing("appliedAt")}
            />
            <Show when={props.details.status === "closed"}>
              <Field
                {...field("closedAt", "Closed")}
                type="date"
                error={errorFor("closedAt")}
                hint={clearing("closedAt")}
              />
            </Show>
          </div>
        </Show>
        <p class="form-error" role="alert">
          {error()}
        </p>
      </Dialog>
      <ConflictDialog conflict={conflict} onSettle={settle} />
    </>
  );
}
