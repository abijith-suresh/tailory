import { Title } from "@solidjs/meta";
import { useNavigate } from "@solidjs/router";
import { createSignal, For, Show } from "solid-js";

import type { ImportPreview } from "../lib/import/import-file";
import { check, wrote } from "../lib/live";
import { toast, UNREACHABLE } from "../lib/toast";
import { importProfileFile } from "../server/profile-functions";
import { undoLoggedChange } from "../server/review-functions";
import { AgentMessage } from "./AgentMessage";
import { FileDrop, ReadingFile, readFile } from "./profile/FileDrop";

/** The board's columns, faint behind the cards, so you can see where applications will land. */
const COLUMNS = ["Drafting", "Applied", "Interviewing", "Closed"] as const;

const undoImport = async (changeId: string) => {
  try {
    const undone = await undoLoggedChange(changeId);
    wrote();
    if (!undone.ok) toast(undone.error, { tone: "error" });
    await check();
  } catch {
    toast(UNREACHABLE, { tone: "error" });
  }
};

const whatToCheck = ({ kind, rolesUnsure }: ImportPreview) => {
  if (kind === "json") return "";
  return rolesUnsure
    ? ". Check which names are roles and which companies."
    : ". Check each section.";
};

/**
 * The home screen of a fresh install: no profile and no applications. Two ways in: ask an agent,
 * or import a resume, which goes straight into the empty profile.
 */
export function FirstRun() {
  const navigate = useNavigate();
  const [reading, setReading] = createSignal("");
  const [error, setError] = createSignal("");

  /** Imports the file. Returns what went wrong, if anything did. */
  const importFile = async (file: File) => {
    const read = await readFile(file);
    if (!read.ok) return read.error;
    const resume = JSON.parse(JSON.stringify(read.preview.resume));
    const saved = await importProfileFile(resume, file.name).catch(() => null);
    if (!saved) return UNREACHABLE;
    if (!saved.ok) return saved.message;
    const { changeId } = saved;
    wrote();
    toast(`Imported ${file.name}${whatToCheck(read.preview)}`, {
      leaves: true,
      duration: 12_000,
      action: changeId ? { label: "Undo", run: () => void undoImport(changeId) } : undefined,
    });
    navigate("/profile");
    return "";
  };

  const take = async (file: File) => {
    setError("");
    setReading(file.name);
    const problem = await importFile(file);
    setReading("");
    setError(problem);
    // The file picker is new on the page, and what had focus is gone.
    if (problem) {
      requestAnimationFrame(() =>
        document.querySelector<HTMLElement>(".import-drop input")?.focus()
      );
    }
  };

  return (
    <div class="first-run">
      <Title>Welcome · Tailory</Title>
      <div class="first-run__board" aria-hidden="true">
        <For each={COLUMNS}>{(column) => <div class="first-run__column">{column}</div>}</For>
      </div>
      <h1 class="first-run__title">Let’s get your resume in</h1>
      <div class="first-run__paths">
        <section class="first-run__card" aria-labelledby="first-run-agent">
          <h2 class="first-run__name" id="first-run-agent">
            Ask your agent
          </h2>
          <p class="first-run__text">
            Paste this into your coding agent. It sets up your profile and tailors each application.
          </p>
          <AgentMessage />
        </section>
        <section class="first-run__card" aria-labelledby="first-run-import">
          <h2 class="first-run__name" id="first-run-import">
            Import a resume
          </h2>
          <p class="first-run__text">Tailory reads it in your browser and fills in your profile.</p>
          <p class="visually-hidden" role="status">
            {reading() && `Reading ${reading()}`}
          </p>
          <Show when={reading()} fallback={<FileDrop onFile={(file) => void take(file)} />}>
            {(name) => <ReadingFile name={name()} />}
          </Show>
          <p class="form-error" role="alert">
            {error()}
          </p>
        </section>
      </div>
    </div>
  );
}
