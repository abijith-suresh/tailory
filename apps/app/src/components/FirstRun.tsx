import { Title } from "@solidjs/meta";
import { useNavigate } from "@solidjs/router";
import { createEffect, createSignal, For, onSettled, Show } from "solid-js";

import { setSentImport, setStartByHand, setUncheckedImport } from "../lib/import/sent";
import { arrive } from "../lib/motion";
import { UNREACHABLE } from "../lib/toast";
import { importProfileFile } from "../server/profile-functions";
import { Bar } from "./Bar";
import { Button } from "./Button";
import { FileDrop, ReadingFile, readFile } from "./profile/FileDrop";

/** The board's columns, faint behind the cards, so you can see where applications will land. */
const COLUMNS = ["Drafting", "Applied", "Interviewing", "Closed"] as const;

/**
 * The home screen of a fresh install: no profile and no applications. Import a resume, which goes
 * straight into the empty profile when everything in it was placed, or fill the profile in by hand.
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

  const byHand = () => {
    setStartByHand(true);
    navigate("/profile");
  };

  const focusStep = (step: string) =>
    document.querySelector<HTMLElement>(`[data-step-focus="${step}"]`)?.focus();
  // The first thing to do.
  onSettled(() => focusStep("pick"));

  // The file picker and the reading line take each other's place, and focus with them.
  createEffect(
    () => (reading() ? "reading" : error() && "pick"),
    (step) => {
      if (step) focusStep(step);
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
        <div class="first-run__card">
          <p class="first-run__text">
            Tailory reads your resume in your browser and fills in your profile.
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
          <Button class="first-run__by-hand" disabled={Boolean(reading())} onClick={byHand}>
            Fill it in by hand
          </Button>
        </div>
      </div>
    </>
  );
}
