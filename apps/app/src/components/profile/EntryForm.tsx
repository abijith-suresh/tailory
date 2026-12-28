import { createId, isPresent, PRESENT, splitList } from "@tailory/core";
import {
  createEffect,
  createSignal,
  For,
  Match,
  Switch as Pick,
  Show,
  snapshot,
  untrack,
} from "solid-js";

import { languageNames } from "../../lib/languages";
import { toast } from "../../lib/toast";
import { Button } from "../Button";
import { Combobox } from "../Combobox";
import { Field, TextArea } from "../Field";
import { Icon } from "../Icon";
import { LinkField } from "../LinkField";
import { MonthPicker } from "../MonthPicker";
import { Switch } from "../Switch";
import { type Entry, type FieldSpec, FLUENCY, type SectionSpec, text } from "./sections";

export type EntryChange = (update: (entry: Entry) => void) => void;

type EntryFormProps = {
  spec: SectionSpec;
  entry: Entry;
  change: EntryChange;
  /** Starts every field id, so two forms on one page don't collide. */
  idPrefix: string;
  /** Where the entry is in the page's data, for its fields' `data-path`. */
  path?: string;
  /** What's wrong, by field key. */
  errors?: Record<string, string>;
  /** The fields an agent changed, where that still waits for review. */
  waiting?: readonly string[];
  /** Applies a date change, which may re-sort the list. The caller can run it through FLIP. */
  onDates?: (apply: () => void) => void;
};

const WIDE_KINDS = new Set(["textarea", "list", "link"]);

const suggestions = (names: readonly string[]) =>
  names.map((name) => ({ value: name, label: name }));

/** The entries the person opened "More" for. They stay that way while the page is open. */
const unfolded = new Set<string>();

/** The fields of one entry, laid out two to a row, its lines, and what is edited less often. */
export function EntryForm(props: EntryFormProps) {
  const id = (key: string) => `${props.idPrefix}-${key}`;
  const path = (key: string) => props.path && `${props.path}/${key}`;
  const value = (key: string) => props.entry[key];
  /** As typed. Trimmed here, a space would go before the next letter comes. */
  const typed = (key: string) => {
    const now = value(key);
    return typeof now === "string" ? now : "";
  };
  const set = (key: string, next: unknown) =>
    props.change((entry) => {
      entry[key] = next;
    });
  const error = (key: string) => props.errors?.[key];
  const setDate = (key: string, next: string) =>
    (props.onDates ?? ((apply) => apply()))(() => set(key, next));

  const more = () => props.spec.fields.filter((spec) => spec.more);
  /** What the folded fields hold: "" when none holds anything. */
  const folded = () =>
    more()
      .map((spec) => String(value(spec.key) ?? "").trim())
      .join("\n")
      .trim();
  /** A folded field with something wrong, or with a change waiting, has to be seen. */
  const needed = () => more().some((spec) => error(spec.key) || props.waiting?.includes(spec.key));
  const startsOpen = () => unfolded.has(props.entry.id) || folded() !== "" || needed();
  const [open, setOpen] = createSignal(untrack(startsOpen));
  // Another entry starts over; text that comes in, say from an agent, shows itself.
  createEffect(
    () => [props.entry.id, folded()] as const,
    ([entry, held], before) => {
      if (!before) return;
      if (entry !== before[0]) setOpen(untrack(startsOpen));
      else if (held !== before[1] && held) setOpen(true);
    }
  );
  createEffect(needed, (now) => {
    if (now) setOpen(true);
  });

  const field = (spec: FieldSpec) => {
    const wide = () => Boolean(spec.wide) || WIDE_KINDS.has(spec.kind ?? "text");
    return (
      <div class={["entry-form__cell", { "entry-form__cell--wide": wide() }]}>
        <Pick
          fallback={
            <Field
              id={id(spec.key)}
              label={spec.label}
              data-path={path(spec.key)}
              autocomplete="off"
              value={typed(spec.key)}
              error={error(spec.key)}
              onInput={(event) => set(spec.key, event.currentTarget.value)}
            />
          }
        >
          <Match when={spec.kind === "textarea"}>
            <TextArea
              id={id(spec.key)}
              label={spec.label}
              data-path={path(spec.key)}
              rows={2}
              value={typed(spec.key)}
              onInput={(event) => set(spec.key, event.currentTarget.value)}
            />
          </Match>
          <Match when={spec.kind === "list"}>
            <ListField
              id={id(spec.key)}
              label={spec.label}
              path={path(spec.key)}
              list={(value(spec.key) as string[] | undefined) ?? []}
              onList={(list) => set(spec.key, list)}
            />
          </Match>
          <Match when={spec.kind === "link"}>
            <LinkField
              id={id(spec.key)}
              label={spec.label}
              data-path={path(spec.key)}
              placeholder="https://"
              value={typed(spec.key)}
              onInput={(next) => set(spec.key, next)}
            />
          </Match>
          <Match when={spec.kind === "language" || spec.kind === "fluency"}>
            <Combobox
              free
              id={id(spec.key)}
              label={spec.label}
              data-path={path(spec.key)}
              options={suggestions(spec.kind === "language" ? languageNames() : FLUENCY)}
              value={typed(spec.key)}
              error={error(spec.key)}
              onChange={(next) => set(spec.key, next ?? "")}
            />
          </Match>
          <Match when={spec.kind === "month"}>
            <MonthPicker
              id={id(spec.key)}
              label={spec.label}
              value={text(value(spec.key))}
              error={error(spec.key)}
              onChange={(next) => setDate(spec.key, next)}
            />
          </Match>
          <Match when={spec.kind === "end"}>
            <MonthPicker
              id={id(spec.key)}
              label={spec.label}
              value={isPresent(text(value(spec.key))) ? "" : text(value(spec.key))}
              disabled={isPresent(text(value(spec.key)))}
              placeholder={isPresent(text(value(spec.key))) ? PRESENT : undefined}
              error={error(spec.key)}
              aside={
                <Switch
                  size="small"
                  label={props.spec.current ?? "Current"}
                  checked={isPresent(text(value(spec.key)))}
                  onChange={(event) =>
                    setDate(spec.key, event.currentTarget.checked ? PRESENT : "")
                  }
                />
              }
              onChange={(next) => setDate(spec.key, next)}
            />
          </Match>
        </Pick>
      </div>
    );
  };

  return (
    <div class="entry-form">
      <div class="entry-form__grid">
        <For each={props.spec.fields.filter((spec) => !spec.more)}>{field}</For>
      </div>
      {props.spec.lines ? (
        <Lines
          entry={props.entry}
          change={props.change}
          idPrefix={props.idPrefix}
          path={path("highlights")}
        />
      ) : null}
      <Show when={more().length > 0}>
        <details
          class="entry-more"
          open={open()}
          onToggle={(event) => setOpen(event.currentTarget.open)}
        >
          {/* A click comes before the panel moves, from the keyboard too. */}
          <summary
            class="button button--secondary button--small"
            onClick={() => {
              if (open()) unfolded.delete(props.entry.id);
              else unfolded.add(props.entry.id);
            }}
          >
            <Icon name="chevron-down" />
            More
          </summary>
          <div class="entry-form__grid">
            <For each={more()}>{field}</For>
          </div>
        </details>
      </Show>
    </div>
  );
}

/** A list as one line with commas. It reports what is typed as it is typed, and tidies it after. */
function ListField(props: {
  id: string;
  label: string;
  path?: string;
  list: string[];
  onList: (list: string[]) => void;
}) {
  const [typed, setTyped] = createSignal<string | null>(null);
  return (
    <Field
      id={props.id}
      label={props.label}
      data-path={props.path}
      data-list=""
      autocomplete="off"
      value={typed() ?? props.list.join(", ")}
      onInput={(event) => {
        setTyped(event.currentTarget.value);
        props.onList(splitList(event.currentTarget.value));
      }}
      onBlur={() => setTyped(null)}
    />
  );
}

/** Focuses an element once the DOM has caught up. */
const focusSoon = (elementId: string) =>
  requestAnimationFrame(() => document.getElementById(elementId)?.focus());

/** The lines (bullets) under an entry. Enter starts a new line under the current one. */
function Lines(props: { entry: Entry; change: EntryChange; idPrefix: string; path?: string }) {
  const lines = () => props.entry.highlights ?? [];
  const lineId = (key: string) => `${props.idPrefix}-line-${key}`;
  const update = (apply: (lines: { id: string; text: string }[]) => void) =>
    props.change((entry) => {
      entry.highlights ??= [];
      apply(entry.highlights);
    });
  const add = (at: number) => {
    const key = createId();
    update((list) => list.splice(at, 0, { id: key, text: "" }));
    focusSoon(lineId(key));
  };
  const remove = (key: string) => {
    const at = lines().findIndex((line) => line.id === key);
    if (at < 0) return;
    const removed = structuredClone(snapshot(lines()[at]));
    update((list) => list.splice(at, 1));
    const next = lines()[Math.min(at, lines().length - 1)];
    focusSoon(next ? lineId(next.id) : `${props.idPrefix}-add-line`);
    // An empty line holds nothing to get back.
    if (!removed.text.trim()) return;
    toast(`Removed bullet ${at + 1}`, {
      action: {
        label: "Undo",
        run: () => {
          update((list) => list.splice(Math.min(at, list.length), 0, structuredClone(removed)));
          focusSoon(lineId(key));
        },
      },
    });
  };

  return (
    <fieldset class="entry-lines">
      <legend class="entry-lines__legend">Bullets</legend>
      <ol class="entry-lines__list">
        <For each={lines()} keyed={(line) => line.id}>
          {(line, index) => (
            <li class="entry-lines__line">
              <label class="visually-hidden" for={lineId(line().id)}>
                Bullet {index() + 1}
              </label>
              <textarea
                id={lineId(line().id)}
                class="input textarea entry-lines__text"
                rows={1}
                value={line().text}
                data-line={line().id}
                data-path={props.path && `${props.path}/${line().id}/text`}
                onInput={(event) => {
                  const value = event.currentTarget.value.replace(/\n/g, " ");
                  const key = line().id;
                  update((list) => {
                    const item = list.find((b) => b.id === key);
                    if (item) item.text = value;
                  });
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
                    event.preventDefault();
                    add(index() + 1);
                  }
                }}
              />
              <Button
                variant="quiet"
                icon
                size="small"
                class="entry-lines__remove"
                aria-label={`Remove bullet ${index() + 1}`}
                onClick={() => remove(line().id)}
              >
                <Icon name="close" />
              </Button>
            </li>
          )}
        </For>
      </ol>
      <Button
        id={`${props.idPrefix}-add-line`}
        size="small"
        class="entry-lines__add"
        onClick={() => add(lines().length)}
      >
        <Icon name="plus" />
        Add a bullet
      </Button>
    </fieldset>
  );
}
