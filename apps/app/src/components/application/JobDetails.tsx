import {
  type ApplicationOutcome,
  type ApplicationStatus,
  type Day,
  dayOf,
  localDay,
} from "@tailory/core";
import { createEffect, createSignal, onSettled, Show, untrack } from "solid-js";

import { dayText, fullTime, stepDayText } from "../../lib/applications";
import { createAutosave } from "../../lib/autosave";
import { arrive } from "../../lib/motion";
import { createSeen } from "../../lib/seen";
import { failedSaveToast } from "../../lib/toast";
import { keepUnsaved } from "../../lib/unsaved";
import type { ApplicationRecord } from "../../server/data";
import type { WriteResult } from "../../server/pages";
import type { PageResult } from "../../server/render";
import { ConflictDialog, createConflict } from "../ConflictDialog";
import { Icon } from "../Icon";
import { Segmented } from "../Segmented";
import { Switch } from "../Switch";
import { readout } from "../tailor/fit";
import type { StepTask } from "./EditNextStep";

export type StatusMove = {
  status: ApplicationStatus;
  outcome?: ApplicationOutcome | null;
  offer?: boolean;
};

type JobDetailsProps = {
  application: ApplicationRecord;
  /** The day it is where the person is. */
  today: Day;
  /** Sets or changes the next step, or clears it. */
  onStep: (task: StepTask) => void;
  page: PageResult | null;
  /** How far it runs over is said here, while the bar over the resume is about something else. */
  saysOver: boolean;
  onFit: (fit: { pageTarget?: number | null; autoFit?: boolean }) => void;
  /** Saves the notes, over any of those in `seen`. */
  saveNotes: (notes: string, seen: string[]) => Promise<WriteResult<unknown>>;
  /** Whether the whole job description shows. */
  open: boolean;
  onOpen: (open: boolean) => void;
};

/** The day something happened, where the person is. */
const dayAt = (iso: string) => localDay(new Date(iso));

const host = (url: string) => {
  try {
    const parsed = new URL(url);
    return `${parsed.host.replace(/^www\./, "")}${parsed.pathname === "/" ? "" : parsed.pathname}`;
  } catch {
    return url;
  }
};

/**
 * The job beside the resume: the next step, page fit, the posting, notes and a short timeline.
 * Status lives in the header's menu, the one place it changes.
 */
export function JobDetails(props: JobDetailsProps) {
  const app = () => props.application;
  const [notes, setNotes] = createSignal(props.application.notes);

  const first = props.application.notes;
  const texts = createSeen();
  const conflict = createConflict();
  const autosave = createAutosave({
    save: async () => {
      const typed = notes();
      const seen = texts.of("notes", first);
      texts.add("notes", typed);
      const result = await props.saveNotes(typed, seen);
      if (result.ok) {
        texts.settle("notes", typed);
        return "saved";
      }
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
    () => props.application,
    ({ notes: saved }) => {
      if (autosave.pending()) return;
      texts.settle("notes", saved);
      setNotes(saved);
    }
  );

  const settle = (keep: "yours" | "theirs") => {
    const theirs = conflict.settle()?.clashes[0]?.theirs ?? "";
    texts.settle("notes", theirs);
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

  /** When it last moved, unless a date above says so. */
  const moved = () => {
    const { createdAt, appliedAt, closedAt, statusChangedAt } = app();
    const said = [dayAt(createdAt), dayOf(appliedAt), dayOf(closedAt)];
    return said.includes(dayAt(statusChangedAt)) ? null : statusChangedAt;
  };
  const editHref = () => `/applications/${app().id}/tailor?sec=job`;
  let stepButton: HTMLButtonElement | undefined;
  let description: HTMLElement | undefined;
  // Open, it was too long to show whole.
  const [cut, setCut] = createSignal(untrack(() => props.open));
  createEffect(
    () => app().jobDescription,
    () => {
      if (description && !untrack(() => props.open))
        setCut(description.scrollHeight > description.clientHeight + 1);
    }
  );

  const targets = () => {
    const values = ["1", "2", "3"];
    const current = app().pageTarget;
    if (current !== null && current > 3) values.push(String(current));
    return values.map((value) => ({ value, label: value }));
  };

  return (
    <div ref={arrive} class="pane-body job">
      <Show when={app().status !== "closed"}>
        <section class="job__section" aria-labelledby="job-step">
          <h3 class="job__title" id="job-step">
            Next step
          </h3>
          <Show when={app().nextStep}>
            {(step) => (
              <p class="job__step">
                {step().text}
                <Show when={dayOf(step().at)}>
                  {(day) => (
                    <>
                      <span class="visually-hidden">, </span>
                      <time class="job__step-day" datetime={day()} title={dayText(day())}>
                        {stepDayText(day(), props.today)}
                      </time>
                    </>
                  )}
                </Show>
              </p>
            )}
          </Show>
          <div class="job__step-actions">
            {/* One button, so that focus stays on it when the step comes or goes. */}
            <button
              ref={(element) => {
                stepButton = element;
              }}
              type="button"
              class="job__more"
              onClick={() => props.onStep("edit")}
            >
              {app().nextStep ? "Change" : "Set next step"}
              <Show when={app().nextStep}>
                <span class="visually-hidden"> next step</span>
              </Show>
            </button>
            <Show when={app().nextStep}>
              <button
                type="button"
                class="job__more"
                onClick={() => {
                  stepButton?.focus({ preventScroll: true });
                  props.onStep("clear");
                }}
              >
                Clear
                <span class="visually-hidden"> next step</span>
              </button>
            </Show>
          </div>
        </section>
      </Show>

      <Show when={!app().sent}>
        <section class="job__section" aria-labelledby="job-fit">
          <h3 class="job__title" id="job-fit">
            Page fit
          </h3>
          <div class="job__fit" data-hold-place>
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
          {/* Otherwise the bar over the resume says how far it runs over. */}
          <p class={["job__fit-result", { "job__fit-result--over": props.page?.fits === false }]}>
            {props.page && (props.page.fits || props.saysOver) ? readout(props.page).text : ""}
          </p>
        </section>
      </Show>

      <section class="job__section" aria-labelledby="job-posting">
        <h3 class="job__title" id="job-posting">
          Job posting
        </h3>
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
            <Show when={!app().postingUrl && !app().sent}>
              <a class="job__more" href={editHref()}>
                Add job posting
              </a>
            </Show>
          }
        >
          {(text) => (
            <>
              <p
                ref={(element) => {
                  description = element;
                }}
                id="job-description"
                class={["job__jd", { "job__jd--open": props.open }]}
              >
                {text()}
              </p>
              <Show when={cut()}>
                <button
                  type="button"
                  class="job__more"
                  aria-expanded={props.open ? "true" : "false"}
                  aria-controls="job-description"
                  onClick={() => props.onOpen(!props.open)}
                >
                  {props.open ? "Show less" : "Show all"}
                </button>
              </Show>
            </>
          )}
        </Show>
        {/* Tailor, where the job is edited while drafting, has no button once it is sent. */}
        <Show when={app().sent}>
          <a class="job__more" href={editHref()}>
            Edit job
          </a>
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
          placeholder="People, salary, what you talked about…"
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
        <h3 class="job__title" id="job-timeline">
          Timeline
        </h3>
        <dl class="job__dates">
          <Moment label="Created" at={app().createdAt} />
          <Moment label="Applied" day={dayOf(app().appliedAt)} />
          <Moment label="Closed" day={dayOf(app().closedAt)} />
          <Moment label="Last moved" at={moved()} />
        </dl>
      </section>
    </div>
  );
}

/** When something happened: a day the person can set, or a moment, which has its time as well. */
function Moment(props: { label: string; day?: Day | null; at?: string | null }) {
  return (
    <Show when={props.day ?? (props.at ? dayAt(props.at) : null)}>
      {(day) => (
        <>
          <dt>{props.label}</dt>
          <dd>
            <time datetime={props.at ?? day()} title={props.at ? fullTime(props.at) : undefined}>
              {dayText(day())}
            </time>
          </dd>
        </>
      )}
    </Show>
  );
}
