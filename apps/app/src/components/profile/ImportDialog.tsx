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
import { Icon } from "../Icon";

export const IMPORT_ACCEPT =
  ".pdf,.docx,.json,application/pdf,application/json,application/vnd.openxmlformats-officedocument.wordprocessingml.document";

type ImportDialogProps = {
  open: boolean;
  onClose: () => void;
  /** Replaces the profile with what the file held. Resolves true once it has. */
  onConfirm: (preview: ImportPreview) => Promise<boolean>;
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

const readFile = async (file: File) => {
  try {
    const { readResumeFile } = await import("../../lib/import/import-file");
    return await readResumeFile(file);
  } catch {
    // What reads files loads on first use, from the server.
    return {
      ok: false as const,
      error: "Couldn’t open that file. Reload the page, then try again.",
    };
  }
};

/**
 * Import a resume: pick or drop a PDF, DOCX or JSON Resume file, see what was found in it, then
 * replace the profile. The file is read in the browser; only what you confirm is saved.
 */
export function ImportDialog(props: ImportDialogProps) {
  const [step, setStep] = createSignal<Step>({ kind: "pick" });
  const [over, setOver] = createSignal(false);
  const [busy, setBusy] = createSignal(false);
  // Counts reads, so a read that finishes after the dialog closed or another file was picked
  // drops its result instead of showing an old file's preview.
  let latest = 0;

  const read = async (file: File | undefined) => {
    if (!file) return;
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
      if (await props.onConfirm(current.preview)) close();
    } finally {
      setBusy(false);
    }
  };

  // Each step's control goes away with the last one, so focus moves to the new step's: the file
  // picker, the reading line, or Replace my profile.
  const openStep = createMemo(() => props.open && step().kind);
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
            Replace my profile
          </Button>
        </Show>
      }
    >
      <p class="visually-hidden" role="status">
        {step().kind === "reading" ? `Reading ${(step() as { name: string }).name}` : swapped()}
      </p>
      <Switch>
        <Match when={step().kind === "pick"}>
          <label
            class={["import-drop", { "import-drop--over": over() }]}
            onDragEnter={(event) => {
              event.preventDefault();
              setOver(true);
            }}
            onDragOver={(event) => {
              event.preventDefault();
              setOver(true);
            }}
            onDragLeave={() => setOver(false)}
            onDrop={(event) => {
              event.preventDefault();
              setOver(false);
              void read(event.dataTransfer?.files[0]);
            }}
          >
            <Icon name="upload" class="import-drop__icon" />
            <span class="import-drop__title">Drop your resume here, or choose a file</span>
            <span class="import-drop__text">PDF, Word (.docx) or JSON Resume</span>
            <input
              type="file"
              class="visually-hidden"
              accept={IMPORT_ACCEPT}
              data-step-focus="pick"
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = "";
                void read(file);
              }}
            />
          </label>
          <Show when={(step() as { error?: string }).error}>
            {(error) => (
              <p class="form-error" role="alert">
                {error()}
              </p>
            )}
          </Show>
        </Match>
        <Match when={step().kind === "reading"}>
          {/* Focus lands here while reading; the always-mounted status above announces it. */}
          <p class="import-reading" tabindex="-1" data-step-focus="reading">
            Reading <b>{(step() as { name: string }).name}</b>
          </p>
          <div class="import-progress" aria-hidden="true">
            <span />
          </div>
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
              <p class="import-found__note">This replaces your profile. You can undo it.</p>
            </div>
          )}
        </Match>
      </Switch>
    </Dialog>
  );
}
