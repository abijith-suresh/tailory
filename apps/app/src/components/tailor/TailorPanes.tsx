import type { JSX } from "@solidjs/web";
import { contactItems, leavesOutEntry, listLines, type ResumeSchema } from "@tailory/core";
import { createSignal, createUniqueId, For, Show } from "solid-js";

import { plural } from "../../lib/review";
import { Checkbox } from "../Checkbox";
import { SectionPane } from "../editor/SectionPane";
import { Field, TextArea } from "../Field";
import { Icon } from "../Icon";
import { LinkField } from "../LinkField";
import { type Entry, type SectionSpec, sortEntries } from "../profile/sections";
import { findWording, isStale, SUMMARY_KEY, type Tailoring } from "./tailoring";

// The middle pane of Tailor, one component per kind of section. They show the profile through
// the application's tailoring and change it only through the actions the editor passes down,
// which apply the change at once and save it.

/** What the panes can do to the application. */
export type TailorActions = {
  /** Put back (true) or leave out an entry, bullet, contact detail or the summary. */
  setIncluded: (id: string, included: boolean) => void;
  /** The wording of a line as it is typed: the preview follows, nothing is saved yet. */
  setWording: (itemId: string, field: string, text: string) => void;
  /** The rewording box closed: save it, to the profile too when asked. */
  commitWording: (itemId: string, field: string, toProfile: boolean) => void;
};

type PaneProps = {
  profile: ResumeSchema;
  tailoring: Tailoring;
  actions: TailorActions;
};

const isOut = (tailoring: Tailoring, id: string) => tailoring.excluded.includes(id);

/** The job description, one click away from every section. It stays open or closed. */
export function JobPeek(props: { text: string; open: boolean; onToggle: (open: boolean) => void }) {
  return (
    <Show when={props.text.trim()}>
      <details
        class="jd-peek"
        open={props.open}
        onToggle={(event) => props.onToggle(event.currentTarget.open)}
      >
        <summary class="jd-peek__summary">
          <Icon name="chevron-right" class="jd-peek__chevron" />
          Job description
        </summary>
        <p class="jd-peek__text">{props.text}</p>
      </details>
    </Show>
  );
}

/** Company, role, posting link and description. Each saves a moment after you stop typing. */
export function JobPane(props: {
  tailoring: Tailoring;
  errors: Record<string, string>;
  onChange: (field: "company" | "role" | "postingUrl" | "jobDescription", value: string) => void;
}) {
  return (
    <SectionPane title="Job">
      <div class="entry-form__grid">
        <div class="entry-form__cell entry-form__cell--wide">
          <Field
            label="Company"
            data-path="application/company"
            value={props.tailoring.company}
            error={props.errors.company}
            onInput={(event) => props.onChange("company", event.currentTarget.value)}
          />
        </div>
        <div class="entry-form__cell entry-form__cell--wide">
          <Field
            label="Role"
            data-path="application/role"
            value={props.tailoring.role}
            error={props.errors.role}
            onInput={(event) => props.onChange("role", event.currentTarget.value)}
          />
        </div>
        <div class="entry-form__cell entry-form__cell--wide">
          <LinkField
            label="Posting link"
            data-path="application/postingUrl"
            placeholder="https://"
            value={props.tailoring.postingUrl}
            error={props.errors.postingUrl}
            onInput={(value) => props.onChange("postingUrl", value)}
          />
        </div>
        <div class="entry-form__cell entry-form__cell--wide">
          <TextArea
            label="Job description"
            data-path="application/jobDescription"
            class="tailor-job__description"
            rows={10}
            value={props.tailoring.jobDescription}
            onInput={(event) => props.onChange("jobDescription", event.currentTarget.value)}
          />
        </div>
      </div>
    </SectionPane>
  );
}

/**
 * Rewording one line for this application: a text box, the profile's words under it when they
 * differ (flagged when the profile changed since), and "Save to profile too". It saves when it
 * closes: focus leaving it, Enter in the text box, or Escape anywhere in it.
 */
function RewordBox(props: {
  label: string;
  /** Show the label over the box, as a field. Lines in a list only name it to screen readers. */
  visibleLabel?: boolean;
  value: string;
  profileText: string;
  reworded: boolean;
  stale: boolean;
  /** Takes focus when it appears: a line opened for rewording. */
  autofocus?: boolean;
  rows?: number;
  onInput: (text: string) => void;
  /** It closed: `byKey` when Enter or Escape closed it, so focus can go back to the line. */
  onDone: (toProfile: boolean, byKey: boolean) => void;
}) {
  const id = createUniqueId();
  const [toProfile, setToProfile] = createSignal(false);
  let byKey = false;
  let box: HTMLDivElement | undefined;
  let input: HTMLTextAreaElement | undefined;

  /** Closes it from a key: focus leaves, it saves, and focus goes back to the line. */
  const close = () => {
    byKey = true;
    const at = document.activeElement;
    if (at instanceof HTMLElement && box?.contains(at)) at.blur();
  };

  return (
    // Escape anywhere in it closes it: the text box, the checkbox, Use profile wording.
    <div
      ref={(element) => {
        box = element;
      }}
      class={["reword", { "reword--field": props.visibleLabel }]}
      data-hold=""
      // A click on anything in the box that takes no focus, like a checkbox's words, leaves focus
      // on the box instead of closing it.
      tabindex={-1}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        close();
      }}
      onFocusOut={(event) => {
        const next = event.relatedTarget as Node | null;
        if (next && box?.contains(next)) return;
        props.onDone(toProfile(), byKey);
        byKey = false;
        setToProfile(false);
      }}
    >
      <Show when={props.visibleLabel}>
        <label class="field__label reword__label" for={id}>
          {props.label}
        </label>
      </Show>
      <textarea
        ref={(element) => {
          input = element;
          if (props.autofocus) {
            // As soon as it is in the page, so the first keys typed after the click land in it.
            const take = () => {
              if (!element.isConnected) return requestAnimationFrame(take);
              element.focus();
              element.setSelectionRange(element.value.length, element.value.length);
            };
            queueMicrotask(take);
          }
        }}
        id={id}
        class="input textarea reword__input"
        aria-label={props.visibleLabel ? undefined : props.label}
        rows={props.rows ?? 2}
        value={props.value}
        onInput={(event) => props.onInput(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (props.visibleLabel || event.key !== "Enter" || event.shiftKey) return;
          event.preventDefault();
          close();
        }}
      />
      <div class="reword__meta">
        <Show when={props.reworded}>
          <p class="reword__from">
            <span class="reword__from-label">Profile:</span> {props.profileText}
            <Show when={props.stale}>
              {" "}
              <span class="reword__stale">Changed in your profile since</span>
            </Show>
          </p>
          <button
            type="button"
            class="reword__use"
            onClick={() => {
              props.onInput(props.profileText);
              input?.focus();
            }}
          >
            Use profile wording
          </button>
        </Show>
        <Checkbox
          class="reword__save"
          label="Save to profile too"
          checked={toProfile()}
          onChange={(event) => setToProfile(event.currentTarget.checked)}
        />
      </div>
    </div>
  );
}

/** "Profile: …" under a reworded line, flagged when the profile changed since. */
function ProfileWording(props: { text: string; stale: boolean }) {
  return (
    <p class="reword__from">
      <span class="reword__from-label">Profile:</span> {props.text}
      <Show when={props.stale}>
        {" "}
        <span class="reword__stale">Changed in your profile since</span>
      </Show>
    </p>
  );
}

/** A field of the basics this application rewords: the headline or the summary. */
function BasicsWording(
  props: PaneProps & { field: "label" | "summary"; label: string; rows: number }
) {
  const profileText = () => props.profile.basics[props.field] ?? "";
  const wording = () => findWording(props.tailoring.rewordings, "basics", props.field);
  return (
    <RewordBox
      label={props.label}
      visibleLabel
      rows={props.rows}
      value={wording()?.text ?? profileText()}
      profileText={profileText()}
      reworded={wording() !== undefined}
      stale={isStale(wording(), profileText())}
      onInput={(text) => props.actions.setWording("basics", props.field, text)}
      onDone={(toProfile) => props.actions.commitWording("basics", props.field, toProfile)}
    />
  );
}

/** The headline for this application, and which contact details it prints. */
export function TailorBasicsPane(props: PaneProps) {
  const items = () => contactItems(props.profile.basics);
  return (
    <SectionPane title="Basics">
      <div class="tailor-basics">
        <BasicsWording {...props} field="label" label="Headline" rows={1} />
        <fieldset class="tailor-ticks">
          <legend class="field__label">Contact details</legend>
          <Show
            when={items().length > 0}
            fallback={
              <p class="tailor-ticks__none">
                No contact details yet. Add them in your <a href="/profile">profile</a>.
              </p>
            }
          >
            <ul class="tailor-ticks__list">
              <For each={items()} keyed={(item) => item.key}>
                {(item) => (
                  <li
                    class={[
                      "tailor-tick",
                      { "tailor-tick--out": isOut(props.tailoring, item().key) },
                    ]}
                  >
                    <label class="tailor-tick__label">
                      <input
                        type="checkbox"
                        class="checkbox__input"
                        checked={!isOut(props.tailoring, item().key)}
                        onChange={(event) =>
                          props.actions.setIncluded(item().key, event.currentTarget.checked)
                        }
                      />
                      <span class="tailor-tick__text">
                        <span class="tailor-tick__name">{item().label}</span>{" "}
                        {item().text.replace(`${item().label}: `, "")}
                      </span>
                    </label>
                  </li>
                )}
              </For>
            </ul>
          </Show>
        </fieldset>
      </div>
    </SectionPane>
  );
}

/** Whether the summary prints, and its wording for this application. */
export function TailorSummaryPane(props: PaneProps & { peek: JSX.Element }) {
  const included = () => !isOut(props.tailoring, SUMMARY_KEY);
  return (
    <SectionPane title="Summary">
      {props.peek}
      <Show
        when={(props.profile.basics.summary ?? "").trim()}
        fallback={
          <div class="pane-empty">
            <p>
              No summary in your profile. Write one in your{" "}
              <a href="/profile?sec=summary">profile</a>.
            </p>
          </div>
        }
      >
        <div class="tailor-summary">
          <Checkbox
            class="tailor-summary__include"
            label="Include a summary"
            checked={included()}
            onChange={(event) =>
              props.actions.setIncluded(SUMMARY_KEY, event.currentTarget.checked)
            }
          />
          <Show when={included()}>
            <BasicsWording
              {...props}
              field="summary"
              label="Summary for this application"
              rows={5}
            />
          </Show>
        </div>
      </Show>
    </SectionPane>
  );
}

type ListProps = PaneProps & {
  spec: SectionSpec;
  peek: JSX.Element;
  open: string | null;
  onOpen: (id: string | null) => void;
  /** The line being reworded, if any. */
  editing: string | null;
  onEdit: (id: string | null) => void;
};

/**
 * A section of entries: a tick on each, newest first. Sections with lines open a row to
 * show them, each with its own tick; click a line to reword it for this application.
 */
export function TailorListPane(props: ListProps) {
  const entries = () =>
    sortEntries(props.spec, (props.profile[props.spec.key] ?? []) as unknown as Entry[]);

  return (
    <SectionPane title={props.spec.title}>
      {props.peek}
      <Show
        when={entries().length > 0}
        fallback={
          <div class="pane-empty">
            <p>
              No {props.spec.many} in your profile. Add them in your{" "}
              <a href={`/profile?sec=${props.spec.key}`}>profile</a>.
            </p>
          </div>
        }
      >
        <ul class="entry-rows tailor-rows">
          <For each={entries()} keyed={(entry) => entry.id}>
            {(entry) => {
              const out = () =>
                leavesOutEntry(props.spec.key, entry(), (id) => isOut(props.tailoring, id));
              // The entry's lists that print as lines, such as its courses, then its bullets.
              const lines = (): Line[] => [
                ...listLines(props.spec.key, entry()),
                ...(entry().highlights ?? []),
              ];
              // Skills and interests are no more than a name and a list, so the row shows its
              // list. One without a name is only the list, and the row's tick is the list's.
              const inline = () => props.spec.key === "skills" || props.spec.key === "interests";
              const group = () => (inline() ? String(entry().name ?? "") : undefined);
              const alone = () => group() === "" && lines().length > 0;
              const expandable = () =>
                !inline() && (Boolean(props.spec.lines) || lines().length > 0);
              const isOpen = () => expandable() && props.open === entry().id;
              const title = () => props.spec.rowTitle(entry()) || `Untitled ${props.spec.one}`;
              const state = () => {
                if (out()) return "Left out";
                if (inline()) return "";
                const kept = lines().filter((line) => !isOut(props.tailoring, line.id)).length;
                if (kept === lines().length) return "";
                return `${kept} of ${plural(lines().length, "bullet")}`;
              };
              const text = () => (
                <>
                  <span class="entry-row__text">
                    <span class="entry-row__title">{title()}</span>
                    <Show when={!inline() && props.spec.rowSub(entry())}>
                      <span class="entry-row__sub">{props.spec.rowSub(entry())}</span>
                    </Show>
                  </span>
                  <span class="entry-row__when">{state()}</span>
                </>
              );
              return (
                <li
                  id={`row-${entry().id}`}
                  class={[
                    "entry-row",
                    "tailor-row",
                    {
                      "entry-row--open": isOpen(),
                      "tailor-row--group": inline(),
                      "tailor-row--out": out(),
                    },
                  ]}
                  data-flip-key={entry().id}
                >
                  <div class={["tailor-row__head", { "tailor-row__head--own": alone() }]}>
                    <input
                      type="checkbox"
                      class="checkbox__input tailor-row__tick"
                      checked={!out()}
                      aria-label={title()}
                      onChange={(event) => {
                        const { checked } = event.currentTarget;
                        props.actions.setIncluded(entry().id, checked);
                        // An agent may have left out the list instead.
                        const list = `${entry().id}:keywords`;
                        if (checked && alone() && isOut(props.tailoring, list)) {
                          props.actions.setIncluded(list, true);
                        }
                      }}
                    />
                    <Show
                      when={!alone()}
                      fallback={
                        <ul class="tailor-row__own">
                          <For each={lines()} keyed={(line) => line.id}>
                            {(line) => <TailorLine {...props} line={line()} out={out()} group="" />}
                          </For>
                        </ul>
                      }
                    >
                      <Show
                        when={expandable()}
                        fallback={<div class="entry-row__button tailor-row__static">{text()}</div>}
                      >
                        <button
                          type="button"
                          class="entry-row__button"
                          aria-expanded={isOpen() ? "true" : "false"}
                          aria-controls={isOpen() ? `row-${entry().id}-panel` : undefined}
                          onClick={() => {
                            props.onEdit(null);
                            props.onOpen(isOpen() ? null : entry().id);
                          }}
                        >
                          {text()}
                          <Icon name="chevron-down" class="entry-row__chevron" />
                        </button>
                      </Show>
                    </Show>
                  </div>
                  <Show when={isOpen() || (inline() && !alone() && lines().length > 0)}>
                    <Show
                      when={lines().length > 0}
                      fallback={
                        <p id={`row-${entry().id}-panel`} class="tailor-lines__none">
                          No bullets.
                        </p>
                      }
                    >
                      <ul id={`row-${entry().id}-panel`} class="tailor-lines">
                        <For each={lines()} keyed={(line) => line.id}>
                          {(line) => (
                            <TailorLine {...props} line={line()} out={out()} group={group()} />
                          )}
                        </For>
                      </ul>
                    </Show>
                  </Show>
                </li>
              );
            }}
          </For>
        </ul>
      </Show>
    </SectionPane>
  );
}

type Line = { id: string; label?: string; text: string };

/** One line of an entry: its tick, and its words, which a click rewords for this application. */
function TailorLine(
  props: ListProps & {
    line: Line;
    /** The whole entry is left out. */
    out: boolean;
    /** For a list that is all a skill group or an interest has: its name, or "". */
    group?: string;
  }
) {
  const lineOut = () => props.out || isOut(props.tailoring, props.line.id);
  const wording = () => findWording(props.tailoring.rewordings, props.line.id, "text");
  const shown = () => wording()?.text ?? props.line.text;
  // A list under an entry says which it is. In a group of its own the heading has said it.
  const named = () =>
    props.group === undefined && props.line.label ? `${props.line.label}: ${shown()}` : shown();
  return (
    <li
      class={[
        "tailor-line",
        { "tailor-line--out": lineOut(), "tailor-line--alone": props.group === "" },
      ]}
      data-line={props.line.id}
    >
      <Show when={props.group !== ""}>
        <input
          type="checkbox"
          class="checkbox__input tailor-line__tick"
          checked={!lineOut()}
          disabled={props.out}
          aria-label={props.group ? `${props.group}: ${shown()}` : named()}
          onChange={(event) =>
            props.actions.setIncluded(props.line.id, event.currentTarget.checked)
          }
        />
      </Show>
      <div class="tailor-line__body">
        <Show when={!lineOut()} fallback={<p class="tailor-line__text">{named()}</p>}>
          <Show
            when={props.editing === props.line.id}
            fallback={
              <>
                <button
                  type="button"
                  class="tailor-line__text tailor-line__reword"
                  title="Reword for this application"
                  onClick={() => props.onEdit(props.line.id)}
                >
                  {named()}
                </button>
                <Show when={wording()}>
                  <ProfileWording
                    text={props.line.text}
                    stale={isStale(wording(), props.line.text)}
                  />
                </Show>
              </>
            }
          >
            <RewordBox
              label={`${props.line.label ?? "Bullet"} for this application`}
              autofocus
              value={shown()}
              profileText={props.line.text}
              reworded={wording() !== undefined}
              stale={isStale(wording(), props.line.text)}
              onInput={(next) => props.actions.setWording(props.line.id, "text", next)}
              onDone={(toProfile, byKey) => {
                const id = props.line.id;
                if (props.editing === id) props.onEdit(null);
                props.actions.commitWording(id, "text", toProfile);
                if (!byKey) return;
                requestAnimationFrame(() =>
                  document
                    .querySelector<HTMLElement>(`[data-line="${id}"] .tailor-line__reword`)
                    ?.focus({ preventScroll: true })
                );
              }}
            />
          </Show>
        </Show>
      </div>
    </li>
  );
}
