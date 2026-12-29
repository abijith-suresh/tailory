import { createSignal } from "solid-js";

import { withHttps } from "../lib/link-site";
import { UNREACHABLE } from "../lib/toast";
import { newApplication } from "../server/functions";
import { Button } from "./Button";
import { Dialog } from "./Dialog";
import { Field, TextArea } from "./Field";
import { Icon } from "./Icon";

const FIELDS = ["company", "role", "postingUrl", "jobDescription"] as const;
type FieldName = (typeof FIELDS)[number];

const fieldId = (name: FieldName) => `new-application-${name}`;
const isField = (name: string | undefined): name is FieldName => FIELDS.includes(name as FieldName);

const create = (input: Record<FieldName, string>) =>
  newApplication(input).catch(() => ({ ok: false as const, error: UNREACHABLE, field: undefined }));

/**
 * "New application", for people who don't use an agent: a button that opens a dialog asking for
 * the job, then goes to the new application. In a bar it is the icon alone on a phone; `written`
 * keeps the words.
 */
export function NewApplication(props: { written?: boolean }) {
  const [open, setOpen] = createSignal(false);
  const [error, setError] = createSignal("");
  // A server error that names a field shows on that field instead.
  const [fieldError, setFieldError] = createSignal<{
    name: FieldName;
    message: string;
  }>();
  const [pending, setPending] = createSignal(false);

  const errorFor = (name: FieldName) =>
    fieldError()?.name === name ? fieldError()?.message : undefined;
  const clearFor = (name: FieldName) => {
    if (fieldError()?.name === name) setFieldError(undefined);
  };

  const submit = async (event: SubmitEvent & { currentTarget: HTMLFormElement }) => {
    const data = new FormData(event.currentTarget);
    setPending(true);
    setError("");
    setFieldError(undefined);
    const result = await create({
      company: String(data.get("company") ?? ""),
      role: String(data.get("role") ?? ""),
      postingUrl: String(data.get("postingUrl") ?? "").trim(),
      jobDescription: String(data.get("jobDescription") ?? ""),
    });
    if (!result.ok) {
      const name = result.field;
      if (isField(name)) {
        setFieldError({ name, message: result.error });
        requestAnimationFrame(() => document.getElementById(fieldId(name))?.focus());
      } else setError(result.error);
      setPending(false);
      return;
    }
    window.location.assign(`/applications/${result.value.id}`);
  };

  return (
    <>
      <Button
        variant="primary"
        aria-label="New application"
        aria-haspopup="dialog"
        onClick={() => {
          setError("");
          setFieldError(undefined);
          setOpen(true);
        }}
      >
        <Icon name="plus" />
        <span class={props.written ? undefined : "button__label"}>New application</span>
      </Button>
      <Dialog
        open={open()}
        onClose={() => setOpen(false)}
        title="New application"
        onSubmit={(event) => void submit(event)}
        footer={
          <>
            <Button onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" variant="primary" busy={pending()}>
              Create application
            </Button>
          </>
        }
      >
        <div class="form-row">
          <Field
            id={fieldId("company")}
            name="company"
            label="Company"
            required
            autocomplete="off"
            error={errorFor("company")}
            onInput={() => clearFor("company")}
          />
          <Field
            id={fieldId("role")}
            name="role"
            label="Role"
            required
            autocomplete="off"
            error={errorFor("role")}
            onInput={() => clearFor("role")}
          />
        </div>
        <Field
          id={fieldId("postingUrl")}
          name="postingUrl"
          label="Posting link"
          type="url"
          inputmode="url"
          spellcheck={false}
          autocapitalize="off"
          optional
          placeholder="https://"
          autocomplete="off"
          error={errorFor("postingUrl")}
          onChange={(event) => {
            event.currentTarget.value = withHttps(event.currentTarget.value);
          }}
          onInput={() => clearFor("postingUrl")}
        />
        <TextArea
          id={fieldId("jobDescription")}
          name="jobDescription"
          label="Job description"
          optional
          rows={5}
          error={errorFor("jobDescription")}
          onInput={() => clearFor("jobDescription")}
        />
        <p class="form-error" role="alert">
          {error()}
        </p>
      </Dialog>
    </>
  );
}
