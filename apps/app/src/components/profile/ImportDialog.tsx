import { createEffect, createMemo, createSignal, For, Match, Show, Switch } from "solid-js";

import {
  describeFound,
  findGaps,
  type ImportGap,
  type ImportPreview,
  swapRoles,
} from "../../lib/import/import-file";
import { Button } from "../Button";
import { Dialog } from "../Dialog";
import { FileDrop, ReadingFile, readFile } from "./FileDrop";

type ImportDialogProps = {
  open: boolean;
  /** There is a profile to replace. */
  replaces: boolean;
  /** A file already read, on the first-run screen, to check before it is imported. */
  read?: ImportPreview | null;
  /** A file read for an empty profile that isn't empty any more: asks about that one. */
  taken?: ImportPreview | null;
  onClose: () => void;
  /**
   * Puts what the file held in the profile, or in its place when the dialog said it `replaces` it.
   * Resolves true once it has.
   */
  onConfirm: (preview: ImportPreview, replaces: boolean) => Promise<boolean>;
};

const GAP_LABELS: Record<ImportGap, string> = {
  name: "your name",
  contact: "an email, phone or link",
  sections: "any experience, education or skills",
  work: "any work experience",
  jobNames: "the role and company of a job",
};

type Step =
  | { kind: "pick"; error?: string }
  | { kind: "reading"; name: string }
  | { kind: "found"; preview: ImportPreview };

/**
 * Import a resume: pick or drop a PDF, DOCX or JSON Resume file, see what was found in it, then
 * replace the profile. The file is read in the browser; only what you confirm is saved.
 */
export function ImportDialog(props: ImportDialogProps) {
  const [step, setStep] = createSignal<Step>({ kind: "pick" });
  const [busy, setBusy] = createSignal(false);
  // Counts reads, so a read that finishes after the dialog closed or another file was picked
  // drops its result instead of showing an old file's preview.
  let latest = 0;

  const read = async (file: File) => {
    const attempt = ++latest;
    setSwapped("");
    setStep({ kind: "reading", name: file.name });
    const outcome = await readFile(file);
    if (attempt !== latest) return;
    setStep(
      outcome.ok
        ? { kind: "found", preview: outcome.preview }
        : { kind: "pick", error: outcome.error }
    );
  };

  const close = () => {
    latest++;
    setStep({ kind: "pick" });
    props.onClose();
  };

  const confirm = async () => {
    const current = step();
    if (current.kind !== "found") return;
    setBusy(true);
    try {
      if (await props.onConfirm(current.preview, props.replaces)) close();
    } finally {
      setBusy(false);
    }
  };

  // Each step's control goes away with the last one, so focus moves to the new step's: the file
  // picker, the reading line, or the button that imports.
  // When the question changed under the button, focus goes to what it says now.
  createEffect(
    () => props.taken ?? props.read,
    (preview) => {
      if (preview) setStep({ kind: "found", preview });
    }
  );
  const openStep = createMemo(() => {
    const { kind } = step();
    return props.open && (kind === "found" && props.taken ? "taken" : kind);
  });
  createEffect(openStep, (kind) => {
    if (!kind) return;
    document
      .querySelector("dialog.import-dialog")
      ?.querySelector<HTMLElement>(`[data-step-focus="${kind}"]`)
      ?.focus();
  });

  const found = () => {
    const current = step();
    return current.kind === "found" ? current.preview : null;
  };
  const [swapped, setSwapped] = createSignal("");
  const unsureJobs = ({ resume, rolesUnsure }: ImportPreview) =>
    resume.work?.filter((job) => rolesUnsure?.includes(job.id)) ?? [];
  const swap = (current: ImportPreview) => {
    const resume = swapRoles(current.resume, current.rolesUnsure ?? []);
    const preview = { ...current, resume };
    setStep({ kind: "found", preview });
    const [job] = unsureJobs(preview);
    setSwapped(`Swapped. First job: ${[job?.position, job?.name].filter(Boolean).join(" at ")}`);
  };
  const gapNote = () => {
    const preview = found();
    const gaps = preview ? findGaps(preview.resume) : [];
    if (gaps.length === 0) return "";
    const missing = gaps.map((gap) => GAP_LABELS[gap]).join(", ");
    return `Not found: ${missing}. Add ${gaps.length === 1 ? "it" : "them"} after importing.`;
  };

  return (
    <Dialog
      open={props.open}
      onClose={close}
      title="Import a resume"
      class="import-dialog"
      busy={busy()}
      footer={
        <Show when={found()}>
          <Button onClick={() => setStep({ kind: "pick" })} disabled={busy()}>
            Choose another file
          </Button>
          <Button
            variant="primary"
            busy={busy()}
            data-step-focus="found"
            onClick={() => void confirm()}
          >
            {props.replaces ? "Replace my profile" : "Import"}
          </Button>
        </Show>
      }
    >
      <p class="visually-hidden" role="status">
        {step().kind === "reading" ? `Reading ${(step() as { name: string }).name}` : swapped()}
      </p>
      <Switch>
        <Match when={step().kind === "pick"}>
          <FileDrop onFile={(file) => void read(file)} />
          <Show when={(step() as { error?: string }).error}>
            {(error) => (
              <p class="form-error" role="alert">
                {error()}
              </p>
            )}
          </Show>
        </Match>
        <Match when={step().kind === "reading"}>
          <ReadingFile name={(step() as { name: string }).name} />
        </Match>
        <Match when={found()}>
          {(preview) => (
            <div class="import-found">
              <p>
                Found in <b>{preview().fileName}</b>:
              </p>
              <ul class="import-found__list">
                <Show when={preview().resume.basics.name?.trim()}>
                  <li>{preview().resume.basics.name}</li>
                </Show>
                <For each={describeFound(preview().resume)}>{(line) => <li>{line}</li>}</For>
              </ul>
              <Show when={preview().rolesUnsure}>
                <p>Are the roles and companies the right way round?</p>
                <table class="import-found__jobs">
                  <thead>
                    <tr>
                      <th scope="col">Role</th>
                      <th scope="col">Company</th>
                    </tr>
                  </thead>
                  <tbody>
                    <For each={unsureJobs(preview())}>
                      {(job) => (
                        <tr>
                          <td>{job.position}</td>
                          <td>{job.name}</td>
                        </tr>
                      )}
                    </For>
                  </tbody>
                </table>
                <Button
                  class="import-found__swap"
                  onClick={() => swap(preview())}
                  disabled={busy()}
                >
                  Swap roles and companies
                </Button>
              </Show>
              <Show when={preview().unplaced}>
                {(headings) => (
                  <p class="import-found__note">
                    Added to your summary, as no section fits: {headings().join(", ")}.
                  </p>
                )}
              </Show>
              <Show when={gapNote()}>
                <p class="import-found__note">{gapNote()}</p>
              </Show>
              <Show when={preview().ignoredFields.length > 0}>
                <p class="import-found__note">
                  Left out, as Tailory doesn't keep them: {preview().ignoredFields.join(", ")}.
                </p>
              </Show>
              <Show when={preview().kind !== "json"}>
                <p class="import-found__note">
                  Reading a {preview().kind === "pdf" ? "PDF" : "Word file"} is best effort. Check
                  each section afterwards.
                </p>
              </Show>
              <Show when={props.replaces}>
                <p class="import-found__note" tabindex="-1" data-step-focus="taken">
                  {props.taken && "Your profile isn’t empty any more. "}
                  This replaces your profile. You can undo it.
                </p>
              </Show>
            </div>
          )}
        </Match>
      </Switch>
    </Dialog>
  );
}
