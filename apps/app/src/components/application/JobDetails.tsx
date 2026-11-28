import type { ApplicationOutcome, ApplicationStatus } from "@tailory/core";
import { createSignal, onCleanup, Show } from "solid-js";

import { fullTime, timeAgo } from "../../lib/applications";
import { createAutosave } from "../../lib/autosave";
import { toast } from "../../lib/toast";
import type { ApplicationRecord } from "../../server/data";
import type { PageResult } from "../../server/render";
import { Icon } from "../Icon";
import { Segmented } from "../Segmented";
import { Select } from "../Select";
import { BOARD_STATUS_LABELS, BOARD_STATUSES, OUTCOME_LABELS, OUTCOMES } from "../StatusTag";
import { Switch } from "../Switch";

export type StatusMove = {
  status: ApplicationStatus;
  outcome?: ApplicationOutcome | null;
  offer?: boolean;
};

type JobDetailsProps = {
  application: ApplicationRecord;
  page: PageResult | null;
  onMove: (move: StatusMove) => void;
  onFit: (fit: { pageTarget?: number | null; autoFit?: boolean }) => void;
  /** Saves the notes. Resolves true once they are saved. */
  saveNotes: (notes: string) => Promise<boolean>;
};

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

/** The job beside the resume: status, page fit, the posting, notes and a short timeline. */
export function JobDetails(props: JobDetailsProps) {
  const app = () => props.application;
  // Choosing Closed asks how it ended before anything is saved.
  const [closing, setClosing] = createSignal(false);
  const [jdOpen, setJdOpen] = createSignal(false);
  const [notes, setNotes] = createSignal(props.application.notes);

  const autosave = createAutosave({
    save: async () => ((await props.saveNotes(notes())) ? "saved" : "failed"),
    onStatus: (status) => {
      if (status === "error") {
        toast("Couldn't save your notes. They're still here.", {
          tone: "error",
          action: { label: "Retry", run: () => void autosave.flush() },
        });
      }
    },
  });
  onCleanup(() => {
    void autosave.flush();
    autosave.dispose();
  });

  const statusValue = () => (closing() ? "closed" : app().status);
  const targets = () => {
    const values = ["1", "2", "3"];
    const current = app().pageTarget;
    if (current !== null && current > 3) values.push(String(current));
    return values.map((value) => ({ value, label: value }));
  };

  return (
    <aside class="job" aria-label="Job details">
      <section class="job__section" aria-labelledby="job-status">
        <h2 class="job__title" id="job-status">
          Status
        </h2>
        <div class="job__row">
          <Select
            label="Status"
            class="job__select"
            options={BOARD_STATUSES.map((value) => ({ value, label: BOARD_STATUS_LABELS[value] }))}
            value={statusValue()}
            onChange={(event) => {
              const status = event.currentTarget.value as ApplicationStatus;
              if (status === "closed") {
                setClosing(true);
                return;
              }
              setClosing(false);
              props.onMove({ status });
            }}
          />
          <Show when={statusValue() === "closed"}>
            <Select
              label="Outcome"
              class="job__select"
              options={[
                ...(app().outcome ? [] : [{ value: "", label: "How did it end?", disabled: true }]),
                ...OUTCOMES.map((value) => ({ value, label: OUTCOME_LABELS[value] })),
              ]}
              value={app().outcome ?? ""}
              onChange={(event) => {
                setClosing(false);
                props.onMove({
                  status: "closed",
                  outcome: event.currentTarget.value as ApplicationOutcome,
                });
              }}
            />
          </Show>
        </div>
        <Show when={statusValue() !== "closed"}>
          <Switch
            label="Offer"
            checked={app().offer}
            onChange={(event) =>
              props.onMove({ status: app().status, offer: event.currentTarget.checked })
            }
          />
        </Show>
      </section>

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
        <Show when={props.page}>
          {(page) => (
            <p class={["job__fit-result", { "job__fit-result--over": !page().fits }]}>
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
          class="input textarea job__notes"
          rows={4}
          placeholder="Interview dates, people, salary…"
          value={notes()}
          onInput={(event) => {
            setNotes(event.currentTarget.value);
            autosave.changed();
          }}
          onBlur={() => void autosave.flush()}
        />
      </section>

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
