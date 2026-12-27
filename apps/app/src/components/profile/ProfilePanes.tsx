import type { JSX } from "@solidjs/web";
import { createId, type ResumeSchema } from "@tailory/core";
import { createSignal, createStore, For, Show, snapshot } from "solid-js";

import { emailProblem, linkProblem, siteFromUrl } from "../../lib/link-site";
import { flip, land } from "../../lib/motion";
import { toast } from "../../lib/toast";
import { Button } from "../Button";
import { CountryPicker } from "../Combobox";
import { Dialog } from "../Dialog";
import { Field, TextArea } from "../Field";
import { Icon } from "../Icon";
import { LinkField } from "../LinkField";
import { type EntryChange, EntryForm } from "./EntryForm";
import {
  blankEntry,
  countOf,
  type Entry,
  entriesOf,
  entryProblem,
  entryWhen,
  type SectionSpec,
  sortEntries,
} from "./sections";

// The middle pane of the profile editor, one component per kind of section. Each changes the
// profile only through `edit`, which the editor saves and previews.

export type Edit = (change: (draft: ResumeSchema) => void) => void;

/** Moving a whole section up or down the page. */
export type SectionMoves = { up?: () => void; down?: () => void; label: string };

/** The heading of the middle pane: title, a line under it, and its actions. */
export function PaneHead(props: {
  title: string;
  sub?: string;
  moves?: SectionMoves;
  children?: JSX.Element;
}) {
  return (
    <div class="pane-head">
      <div class="pane-head__text">
        <h2 class="pane-head__title" id="pane-title" tabindex="-1">
          {props.title}
        </h2>
        <Show when={props.sub}>
          <p class="pane-head__sub">{props.sub}</p>
        </Show>
      </div>
      <div class="pane-head__actions">
        <Show when={props.moves}>
          {(moves) => (
            <div class="pane-head__order" role="group" aria-label="Section order">
              <Button
                size="small"
                icon
                disabled={!moves().up}
                aria-label={`Move ${moves().label} up the page`}
                title="Move up the page"
                onClick={() => moves().up?.()}
              >
                <Icon name="arrow-up" />
              </Button>
              <Button
                size="small"
                icon
                disabled={!moves().down}
                aria-label={`Move ${moves().label} down the page`}
                title="Move down the page"
                onClick={() => moves().down?.()}
              >
                <Icon name="arrow-down" />
              </Button>
            </div>
          )}
        </Show>
        {props.children}
      </div>
    </div>
  );
}

/**
 * Errors for fields checked when you leave them. Leaving a field shows what's wrong with it;
 * typing only takes an error away once the value is right, so nothing turns red mid-word.
 */
function leaveChecks() {
  const [errors, setErrors] = createSignal<Record<string, string>>({});
  const set = (key: string, problem: string | undefined) =>
    setErrors((current) => {
      if (current[key] === problem) return current;
      const next = { ...current };
      if (problem) next[key] = problem;
      else delete next[key];
      return next;
    });
  return {
    error: (key: string) => errors()[key],
    left: set,
    typed: (key: string, problem: string | undefined) => {
      if (errors()[key] && !problem) set(key, undefined);
    },
  };
}

/** Name, headline, contact details and links. Every field saves as you type. */
export function BasicsPane(props: { resume: ResumeSchema; edit: Edit }) {
  const basics = () => props.resume.basics;
  const set = (key: "name" | "label" | "email" | "phone" | "url", value: string) =>
    props.edit((draft) => {
      draft.basics[key] = value;
    });
  const setLocation = (key: "city" | "region" | "countryCode", value: string | undefined) =>
    props.edit((draft) => {
      draft.basics.location ??= {};
      draft.basics.location[key] = value ?? "";
    });
  const checks = leaveChecks();

  return (
    <div class="pane">
      <PaneHead title="Basics" />
      <div class="entry-form__grid">
        <div class="entry-form__cell entry-form__cell--wide">
          <Field
            label="Name"
            data-path="resume/basics/name"
            autocomplete="name"
            value={basics().name ?? ""}
            onInput={(event) => set("name", event.currentTarget.value)}
          />
        </div>
        <div class="entry-form__cell entry-form__cell--wide">
          <Field
            label="Headline"
            data-path="resume/basics/label"
            value={basics().label ?? ""}
            onInput={(event) => set("label", event.currentTarget.value)}
          />
        </div>
        <div class="entry-form__cell">
          <Field
            label="Email"
            data-path="resume/basics/email"
            type="email"
            autocomplete="email"
            spellcheck={false}
            autocapitalize="off"
            value={basics().email ?? ""}
            error={checks.error("email")}
            onInput={(event) => {
              set("email", event.currentTarget.value);
              checks.typed("email", emailProblem(event.currentTarget.value));
            }}
            onBlur={(event) => checks.left("email", emailProblem(event.currentTarget.value))}
          />
        </div>
        <div class="entry-form__cell">
          <Field
            label="Phone"
            data-path="resume/basics/phone"
            type="tel"
            autocomplete="tel"
            value={basics().phone ?? ""}
            onInput={(event) => set("phone", event.currentTarget.value)}
          />
        </div>
        <div class="entry-form__cell">
          <Field
            label="City"
            data-path="resume/basics/location/city"
            autocomplete="address-level2"
            value={basics().location?.city ?? ""}
            onInput={(event) => setLocation("city", event.currentTarget.value)}
          />
        </div>
        <div class="entry-form__cell">
          <Field
            label="Region"
            data-path="resume/basics/location/region"
            autocomplete="address-level1"
            value={basics().location?.region ?? ""}
            onInput={(event) => setLocation("region", event.currentTarget.value)}
          />
        </div>
        <div class="entry-form__cell">
          <CountryPicker
            value={basics().location?.countryCode || undefined}
            onChange={(code) => setLocation("countryCode", code)}
          />
        </div>
        <div class="entry-form__cell entry-form__cell--wide">
          <LinkField
            label="Website"
            data-path="resume/basics/url"
            placeholder="https://"
            value={basics().url ?? ""}
            error={checks.error("url")}
            onInput={(value) => {
              set("url", value);
              checks.typed("url", linkProblem(value));
            }}
            onBlur={(event) => checks.left("url", linkProblem(event.currentTarget.value))}
          />
        </div>
      </div>
      <Links resume={props.resume} edit={props.edit} checks={checks} />
    </div>
  );
}

function Links(props: {
  resume: ResumeSchema;
  edit: Edit;
  checks: ReturnType<typeof leaveChecks>;
}) {
  const links = () => props.resume.basics.profiles ?? [];
  const fieldId = (id: string) => `link-${id}`;
  const focusSoon = (elementId: string) =>
    requestAnimationFrame(() => document.getElementById(elementId)?.focus());
  // An imported link may name a network and a username in place of an address.
  const byName = ({ network, username }: { network?: string; username?: string }) =>
    username?.trim() ? [network?.trim(), username.trim()].filter(Boolean).join(": ") : "";
  // Its network's name, to put back when a typed address is taken out again.
  const networks = new Map<string, string>();

  const remove = (id: string) => {
    const at = links().findIndex((item) => item.id === id);
    if (at < 0) return;
    const removed = structuredClone(snapshot(links()[at]));
    props.edit((draft) => {
      draft.basics.profiles?.splice(at, 1);
    });
    props.checks.left(fieldId(id), undefined);
    focusSoon("add-link");
    // An empty link holds nothing to get back.
    const held = removed.url?.trim() || byName(removed);
    if (!held) return;
    const site = siteFromUrl(removed.url ?? "");
    toast(site?.known ? `Removed the ${site.label} link` : `Removed ${held}`, {
      action: {
        label: "Undo",
        run: () => {
          props.edit((draft) => {
            draft.basics.profiles ??= [];
            const list = draft.basics.profiles;
            list.splice(Math.min(at, list.length), 0, structuredClone(removed));
          });
          focusSoon(fieldId(id));
        },
      },
    });
  };

  return (
    <fieldset class="basics-links">
      <legend class="entry-lines__legend">Links</legend>
      <ol class="basics-links__list">
        <For each={links()} keyed={(link) => link.id}>
          {(link, index) => (
            <li class="basics-links__row">
              <LinkField
                id={fieldId(link().id)}
                label={`Link ${index() + 1}`}
                data-path={`resume/basics/profiles/${link().id}/url`}
                class="basics-links__field"
                placeholder={byName(link()) || "https://"}
                value={link().url ?? ""}
                error={props.checks.error(fieldId(link().id))}
                onInput={(value) => {
                  const id = link().id;
                  props.edit((draft) => {
                    const item = draft.basics.profiles?.find((p) => p.id === id);
                    if (!item) return;
                    if (item.username && !networks.has(id)) networks.set(id, item.network ?? "");
                    item.url = value;
                    item.network = siteFromUrl(value)?.network ?? networks.get(id) ?? "";
                  });
                  props.checks.typed(fieldId(id), linkProblem(value));
                }}
                onBlur={(event) =>
                  props.checks.left(fieldId(link().id), linkProblem(event.currentTarget.value))
                }
              />
              <Button
                variant="quiet"
                icon
                size="small"
                aria-label={`Remove ${siteFromUrl(link().url ?? "")?.label ?? `link ${index() + 1}`}`}
                onClick={() => remove(link().id)}
              >
                <Icon name="close" />
              </Button>
            </li>
          )}
        </For>
      </ol>
      <Button
        id="add-link"
        size="small"
        onClick={() => {
          const id = createId();
          props.edit((draft) => {
            draft.basics.profiles ??= [];
            draft.basics.profiles.push({ id, network: "", username: "", url: "" });
          });
          focusSoon(fieldId(id));
        }}
      >
        <Icon name="plus" />
        Add link
      </Button>
    </fieldset>
  );
}

/** The summary: one text box that grows with its text. */
export function SummaryPane(props: { resume: ResumeSchema; edit: Edit; moves: SectionMoves }) {
  return (
    <div class="pane">
      <PaneHead title="Summary" moves={props.moves} />
      <TextArea
        label="Summary"
        data-path="resume/basics/summary"
        rows={6}
        value={props.resume.basics.summary ?? ""}
        onInput={(event) => {
          const value = event.currentTarget.value;
          props.edit((draft) => {
            draft.basics.summary = value;
          });
        }}
      />
    </div>
  );
}

type ListPaneProps = {
  spec: SectionSpec;
  resume: ResumeSchema;
  edit: Edit;
  moves: SectionMoves;
  /** The entry open for editing, if any. */
  open: string | null;
  onOpen: (id: string | null) => void;
  /** An entry was just added: the preview points at it for a moment. */
  onLanded: (id: string) => void;
};

/** Lines with text only: an empty line is one the person never filled in. */
const tidy = (entry: Entry): Entry =>
  entry.highlights
    ? { ...entry, highlights: entry.highlights.filter((l) => l.text.trim()) }
    : entry;

/** A section of entries: compact rows, newest first. A row opens in place; Add opens a dialog. */
export function ListPane(props: ListPaneProps) {
  let list: HTMLUListElement | undefined;
  let pane: HTMLDivElement | undefined;
  const entries = () => (props.resume[props.spec.key] ?? []) as unknown as Entry[];
  const rows = () => sortEntries(props.spec, entries());
  const [errors, setErrors] = createSignal<Record<string, string>>({});
  const [adding, setAdding] = createSignal(false);
  const [addErrors, setAddErrors] = createSignal<Record<string, string>>({});
  const [draft, setDraft] = createStore<Entry>(blankEntry(props.spec, "draft"));

  const key = () => props.spec.key;
  const rowId = (id: string) => `row-${id}`;

  /** Keeps the stored entries in the order the rows show, so the page prints them that way. */
  const sortStored = (resume: ResumeSchema) => {
    const sorted = sortEntries(props.spec, entriesOf(resume, key()));
    entriesOf(resume, key()).splice(0, sorted.length, ...sorted);
  };

  const changeEntry =
    (id: string): EntryChange =>
    (update) => {
      props.edit((resume) => {
        const entry = entriesOf(resume, key()).find((item) => item.id === id);
        if (entry) update(entry);
      });
      if (Object.keys(errors()).length > 0) setErrors({});
    };

  const reflow = (apply: () => void) => {
    const run = () => {
      apply();
      props.edit(sortStored);
    };
    if (list) void flip(list, run);
    else run();
  };

  const done = (entry: Entry) => {
    const problem = entryProblem(props.spec, entry);
    if (problem) {
      setErrors({ [problem[0]]: problem[1] });
      requestAnimationFrame(() => document.getElementById(`i-${problem[0]}`)?.focus());
      return;
    }
    // Lines left empty go when the entry closes.
    if (entry.highlights?.some((line) => !line.text.trim())) {
      changeEntry(entry.id)((stored) => {
        stored.highlights = stored.highlights?.filter((line) => line.text.trim());
      });
    }
    setErrors({});
    props.onOpen(null);
    requestAnimationFrame(() =>
      document.querySelector<HTMLElement>(`#${rowId(entry.id)} .entry-row__button`)?.focus()
    );
  };

  const remove = (entry: Entry) => {
    const at = entries().findIndex((item) => item.id === entry.id);
    if (at < 0) return;
    const removed = structuredClone(snapshot(entry)) as Entry;
    const label = props.spec.rowTitle(entry) || `this ${props.spec.one}`;
    // Focus was on Delete, which goes with the row: it moves to the next row, else the one
    // before, else Add.
    const shown = rows();
    const here = shown.findIndex((item) => item.id === entry.id);
    const neighbour = shown[here + 1] ?? shown[here - 1];
    props.onOpen(null);
    const apply = () =>
      props.edit((resume) => {
        entriesOf(resume, key()).splice(at, 1);
      });
    if (list) void flip(list, apply);
    else apply();
    requestAnimationFrame(() =>
      (neighbour
        ? document.querySelector<HTMLElement>(`#${rowId(neighbour.id)} .entry-row__button`)
        : pane?.querySelector<HTMLElement>("[data-add-entry]")
      )?.focus()
    );
    toast(`Deleted ${label}`, {
      action: {
        label: "Undo",
        run: () => {
          const back = () =>
            props.edit((resume) => {
              entriesOf(resume, key()).splice(at, 0, removed);
              sortStored(resume);
            });
          if (list) void flip(list, back);
          else back();
          props.onOpen(removed.id);
        },
      },
    });
  };

  const openAdd = () => {
    setDraft(() => blankEntry(props.spec, createId()));
    setAddErrors({});
    setAdding(true);
  };

  const submitAdd = async () => {
    const entry = tidy(structuredClone(snapshot(draft)) as Entry);
    const problem = entryProblem(props.spec, entry);
    if (problem) {
      setAddErrors({ [problem[0]]: problem[1] });
      document.getElementById(`d-${problem[0]}`)?.focus();
      return;
    }
    setAdding(false);
    const apply = () =>
      props.edit((resume) => {
        entriesOf(resume, key()).push(entry);
        sortStored(resume);
      });
    if (list) await flip(list, apply);
    else apply();
    props.onLanded(entry.id);
    requestAnimationFrame(() => {
      const row = document.getElementById(rowId(entry.id));
      if (row) land(row);
    });
  };

  return (
    <div
      class="pane"
      ref={(element) => {
        pane = element;
      }}
    >
      <PaneHead
        title={props.spec.title}
        sub={
          rows().length > 0
            ? `${countOf(props.spec, rows().length)}${props.spec.dates ? ", newest first" : ""}`
            : undefined
        }
        moves={rows().length > 0 ? props.moves : undefined}
      >
        <Button size="small" data-add-entry onClick={openAdd}>
          <Icon name="plus" />
          Add {props.spec.one}
        </Button>
      </PaneHead>

      <Show
        when={rows().length > 0}
        fallback={
          <div class="pane-empty">
            <p>No {props.spec.many} yet.</p>
            <Button variant="primary" size="small" data-add-entry onClick={openAdd}>
              <Icon name="plus" />
              Add {props.spec.one}
            </Button>
          </div>
        }
      >
        <ul
          class="entry-rows"
          ref={(element) => {
            list = element;
          }}
        >
          <For each={rows()} keyed={(entry) => entry.id}>
            {(entry) => {
              const isOpen = () => props.open === entry().id;
              return (
                <li
                  id={rowId(entry().id)}
                  class={["entry-row", { "entry-row--open": isOpen() }]}
                  data-flip-key={entry().id}
                >
                  <button
                    type="button"
                    class="entry-row__button"
                    aria-expanded={isOpen() ? "true" : "false"}
                    aria-controls={isOpen() ? `${rowId(entry().id)}-panel` : undefined}
                    onClick={() => {
                      if (isOpen()) done(entry());
                      else {
                        setErrors({});
                        props.onOpen(entry().id);
                      }
                    }}
                  >
                    <span class="entry-row__text">
                      <span class="entry-row__title">
                        {props.spec.rowTitle(entry()) || `New ${props.spec.one}`}
                      </span>
                      <Show when={props.spec.rowSub(entry())}>
                        <span class="entry-row__sub">{props.spec.rowSub(entry())}</span>
                      </Show>
                    </span>
                    <Show when={entryWhen(props.spec, entry())}>
                      <span class="entry-row__when">{entryWhen(props.spec, entry())}</span>
                    </Show>
                    <Icon name="chevron-down" class="entry-row__chevron" />
                  </button>
                  <Show when={isOpen()}>
                    <div
                      id={`${rowId(entry().id)}-panel`}
                      class="entry-row__body"
                      onKeyDown={(event) => {
                        if (event.key !== "Escape" || event.defaultPrevented) return;
                        event.preventDefault();
                        done(entry());
                      }}
                    >
                      <EntryForm
                        spec={props.spec}
                        entry={entry()}
                        change={changeEntry(entry().id)}
                        idPrefix="i"
                        path={`resume/${props.spec.key}/${entry().id}`}
                        errors={errors()}
                        onDates={reflow}
                      />
                      <div class="entry-row__foot">
                        <Button variant="danger" size="small" onClick={() => remove(entry())}>
                          Delete
                        </Button>
                        <Button size="small" onClick={() => done(entry())}>
                          Done
                        </Button>
                      </div>
                    </div>
                  </Show>
                </li>
              );
            }}
          </For>
        </ul>
      </Show>

      <Dialog
        open={adding()}
        onClose={() => setAdding(false)}
        title={`Add ${props.spec.one}`}
        class="add-entry"
        onSubmit={() => void submitAdd()}
        footer={
          <>
            <Button onClick={() => setAdding(false)}>Cancel</Button>
            <Button variant="primary" type="submit">
              Add {props.spec.one}
            </Button>
          </>
        }
      >
        <EntryForm
          spec={props.spec}
          entry={draft}
          idPrefix="d"
          errors={addErrors()}
          change={(update) => {
            setDraft((entry) => {
              update(entry);
            });
            if (Object.keys(addErrors()).length > 0) setAddErrors({});
          }}
        />
      </Dialog>
    </div>
  );
}
