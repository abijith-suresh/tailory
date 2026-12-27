import type { ApplicationOutcome, ApplicationStatus } from "@tailory/core";
import { createEffect, createSignal, onSettled, Show } from "solid-js";

import { fullTime, timeAgo } from "../../lib/applications";
import { createAutosave } from "../../lib/autosave";
import { failedSaveToast } from "../../lib/toast";
import { keepUnsaved } from "../../lib/unsaved";
import type { ApplicationRecord } from "../../server/data";
import type { WriteResult } from "../../server/pages";
import type { PageResult } from "../../server/render";
import { ConflictDialog, createConflict } from "../ConflictDialog";
import { Icon } from "../Icon";
import { Segmented } from "../Segmented";
import { Switch } from "../Switch";

export type StatusMove = {
  status: ApplicationStatus;
  outcome?: ApplicationOutcome | null;
  offer?: boolean;
};

type JobDetailsProps = {
  application: ApplicationRecord;
  page: PageResult | null;
  onFit: (fit: { pageTarget?: number | null; autoFit?: boolean }) => void;
  /** Saves the notes, over any of those in `seen`. */
  saveNotes: (notes: string, seen: string[]) => Promise<WriteResult<unknown>>;
};

/** How many of the versions it sent, besides the latest, it remembers. */
const KEPT = 4;

const shortDate = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

const host = (url: string) => {
  try {
    const parsed = new URL(url);
    return `${parsed.host.replace(/^www\./, "")}${parsed.pathname === "/" ? "" : parsed.pathname}`;
  } catch {
    return url;
  }
};

/**
 * The job beside the resume: page fit, the posting, notes and a short timeline. Status lives in
 * the header's menu, the one place it changes.
 */
export function JobDetails(props: JobDetailsProps) {
  const app = () => props.application;
  const [jdOpen, setJdOpen] = createSignal(false);
  const [notes, setNotes] = createSignal(props.application.notes);

  // The notes the person has seen, which a save may write over: as loaded, and as sent since.
  let loaded = props.application.notes;
  let sent: string[] = [];
  const conflict = createConflict();
  const autosave = createAutosave({
    save: async () => {
      const typed = notes();
      const seen = [loaded, ...sent];
      // They may be saved even when no answer comes.
      sent = [...sent.slice(-KEPT), typed];
      const result = await props.saveNotes(typed, seen);
      if (result.ok) return "saved";
      if (!result.conflict) return { refused: result.error };
      conflict.ask(result.conflict);
      return "conflict";
    },
    onStatus: failedSaveToast(
      "Couldn’t save your notes. They’re still here.",
      () => void autosave.flush()
    ),
  });
  // The notes can change under this field. What is being typed stays.
  createEffect(
    () => props.application.notes,
    (saved) => {
      if (autosave.pending()) return;
      loaded = saved;
      sent = [];
      setNotes(saved);
    }
  );

  const settle = (keep: "yours" | "theirs") => {
    const theirs = conflict.settle()?.clashes[0]?.theirs ?? "";
    sent = [...sent.slice(-KEPT), theirs];
    if (keep === "yours") void autosave.retry();
    else {
      setNotes(theirs);
      autosave.reset();
    }
  };

  onSettled(() => {
    const done = keepUnsaved({
      pending: autosave.pending,
      save: () => {
        conflict.open();
        return autosave.flush();
      },
      refused: autosave.refused,
    });
    return () => {
      done();
      autosave.dispose();
    };
  });

  const targets = () => {
    const values = ["1", "2", "3"];
    const current = app().pageTarget;
    if (current !== null && current > 3) values.push(String(current));
    return values.map((value) => ({ value, label: value }));
  };

  return (
    <aside class="job" aria-label="Job details">
      <section class="job__section" aria-labelledby="job-fit">
        <h2 class="job__title" id="job-fit">
          Page fit
        </h2>
        <div class="job__fit">
          <Segmented
            label="Pages"
            options={targets()}
            value={app().pageTarget === null ? "" : String(app().pageTarget)}
            onChange={(value) => props.onFit({ pageTarget: Number(value) })}
          />
          <Switch
            label="Tighten"
            checked={app().autoFit}
            disabled={app().pageTarget === null}
            onChange={(event) => props.onFit({ autoFit: event.currentTarget.checked })}
          />
        </div>
        {/* Over the target, the bar above the resume says so; this says only what fits. */}
        <Show when={props.page?.fits ? props.page : null}>
          {(page) => (
            <p class="job__fit-result">
              {page().message[0]?.toUpperCase()}
              {page().message.slice(1)}
            </p>
          )}
        </Show>
      </section>

      <section class="job__section" aria-labelledby="job-posting">
        <h2 class="job__title" id="job-posting">
          Job posting
        </h2>
        <Show when={app().postingUrl}>
          {(url) => (
            <a class="posting-link" href={url()} target="_blank" rel="noopener noreferrer">
              <span class="posting-link__text">{host(url())}</span>
              <Icon name="external" />
              <span class="visually-hidden"> (opens in a new tab)</span>
            </a>
          )}
        </Show>
        <Show
          when={app().jobDescription}
          fallback={
            <Show when={!app().postingUrl}>
              <p class="job__empty">No posting saved.</p>
            </Show>
          }
        >
          {(text) => (
            <>
              <p id="job-description" class={["job__jd", { "job__jd--open": jdOpen() }]}>
                {text()}
              </p>
              <button
                type="button"
                class="job__more"
                aria-expanded={jdOpen() ? "true" : "false"}
                aria-controls="job-description"
                onClick={() => setJdOpen(!jdOpen())}
              >
                {jdOpen() ? "Show less" : "Show all"}
              </button>
            </>
          )}
        </Show>
      </section>

      <section class="job__section">
        <label class="job__title" for="job-notes">
          Notes
        </label>
        <textarea
          id="job-notes"
          data-path="application/notes"
          class="input textarea job__notes"
          rows={4}
          placeholder="Interview dates, people, salary…"
          value={notes()}
          onInput={(event) => {
            setNotes(event.currentTarget.value);
            autosave.changed();
            conflict.remind();
          }}
          onBlur={() => void autosave.flush()}
        />
      </section>

      <ConflictDialog conflict={conflict} onSettle={settle} />

      <section class="job__section" aria-labelledby="job-timeline">
        <h2 class="job__title" id="job-timeline">
          Timeline
        </h2>
        <dl class="job__dates">
          <dt>Created</dt>
          <dd>
            <time datetime={app().createdAt} title={fullTime(app().createdAt)}>
              {shortDate(app().createdAt)}
            </time>
          </dd>
          <Show when={app().appliedAt}>
            {(at) => (
              <>
                <dt>Applied</dt>
                <dd>
                  <time datetime={at()} title={fullTime(at())}>
                    {shortDate(at())}
                  </time>
                </dd>
              </>
            )}
          </Show>
          <dt>Last moved</dt>
          <dd>
            <time datetime={app().statusChangedAt} title={fullTime(app().statusChangedAt)}>
              {timeAgo(app().statusChangedAt)}
            </time>
          </dd>
        </dl>
      </section>
    </aside>
  );
}
