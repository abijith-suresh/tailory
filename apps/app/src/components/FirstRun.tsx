import { Title } from "@solidjs/meta";
import { useNavigate } from "@solidjs/router";
import { createEffect, createSignal, For, Show } from "solid-js";

import { setSentImport, setUncheckedImport } from "../lib/import/sent";
import { arrive } from "../lib/motion";
import { UNREACHABLE } from "../lib/toast";
import { importProfileFile } from "../server/profile-functions";
import { AgentMessage } from "./AgentMessage";
import { Bar } from "./Bar";
import { FileDrop, ReadingFile, readFile } from "./profile/FileDrop";

/** The board's columns, faint behind the cards, so you can see where applications will land. */
const COLUMNS = ["Drafting", "Applied", "Interviewing", "Closed"] as const;

/**
 * The home screen of a fresh install: no profile and no applications. Two ways in: ask an agent,
 * or import a resume, which goes straight into the empty profile when everything in it was placed.
 */
export function FirstRun() {
  const navigate = useNavigate();
  const [reading, setReading] = createSignal("");
  const [error, setError] = createSignal("");

  /** Imports the file. Returns what went wrong, if anything did. */
  const importFile = async (file: File) => {
    const read = await readFile(file);
    if (!read.ok) return read.error;
    const { preview } = read;
    if (preview.unplaced || preview.rolesUnsure || preview.ignoredFields.length > 0) {
      setUncheckedImport(preview);
      navigate("/profile");
      return "";
    }
    const resume = JSON.parse(JSON.stringify(preview.resume));
    const result = await importProfileFile(resume, file.name, false).catch(() => null);
    if (!result) return UNREACHABLE;
    if (!result.ok && result.reason === "invalid") return result.message;
    setSentImport({ preview, result });
    navigate("/profile");
    return "";
  };

  const take = async (file: File) => {
    setError("");
    setReading(file.name);
    const problem = await importFile(file);
    setReading("");
    setError(problem);
  };

  // The file picker and the reading line take each other's place, and focus with them.
  createEffect(
    () => (reading() ? "reading" : error() && "pick"),
    (step) => {
      if (step) document.querySelector<HTMLElement>(`[data-step-focus="${step}"]`)?.focus();
    }
  );

  return (
    <>
      <Title>Welcome · Tailory</Title>
      <Bar title="Let’s get your resume in" level={1} look="greeting" />
      <div ref={arrive} class="pane-body first-run">
        <div class="first-run__board" aria-hidden="true">
          <For each={COLUMNS}>{(column) => <div class="first-run__column">{column}</div>}</For>
        </div>
        <div class="first-run__paths">
          <section class="first-run__card" aria-labelledby="first-run-agent">
            <h2 class="first-run__name" id="first-run-agent">
              Ask your agent
            </h2>
            <p class="first-run__text">
              Paste this into your coding agent. It sets up your profile and tailors each
              application.
            </p>
            <AgentMessage />
          </section>
          <section class="first-run__card" aria-labelledby="first-run-import">
            <h2 class="first-run__name" id="first-run-import">
              Import a resume
            </h2>
            <p class="first-run__text">
              Tailory reads it in your browser and fills in your profile.
            </p>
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
    </>
  );
}
