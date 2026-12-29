import { useSearchParams } from "@solidjs/router";
import {
  normalizeResume,
  profileSectionOrder,
  type ResumeSchema,
  type ResumeSectionKey,
  validateResumeForExport,
} from "@tailory/core";
import {
  createEffect,
  createMemo,
  createSignal,
  createStore,
  onSettled,
  Show,
  snapshot,
  untrack,
} from "solid-js";

import { type AutosaveStatus, createAutosave, type SaveOutcome } from "../../lib/autosave";
import { startDownload } from "../../lib/download";
import { carry, merge, sameJson, type Tree, valueAt } from "../../lib/edits";
import { focusIsAdrift, inPlace, keepField } from "../../lib/focus";
import type { ImportPreview } from "../../lib/import/import-file";
import {
  type SentImport,
  sentImport,
  setSentImport,
  setStartByHand,
  setUncheckedImport,
  startByHand,
  uncheckedImport,
} from "../../lib/import/sent";
import { check, stopped, wrote } from "../../lib/live";
import { arrive } from "../../lib/motion";
import { textLeft } from "../../lib/pdf-marks";
import { isUnstarted, withSavedLinks } from "../../lib/profile";
import { plural } from "../../lib/review";
import { moveSection } from "../../lib/section-order";
import { failedSaveToast, toast, UNREACHABLE } from "../../lib/toast";
import { keepUnsaved } from "../../lib/unsaved";
import {
  getProfileState,
  importProfileFile,
  previewProfile,
  saveProfileEdit,
} from "../../server/profile-functions";
import type { ImportResult, ProfileState, SaveResult } from "../../server/profile-page";
import type { PrintedPreview } from "../../server/render";
import { undoLoggedChange } from "../../server/review-functions";
import { Bar } from "../Bar";
import { Button } from "../Button";
import { ConflictDialog, createConflict } from "../ConflictDialog";
import { goTo } from "../editor/go-to";
import { type EditorSection, SectionEditor, SectionMenu } from "../editor/SectionEditor";
import { Icon } from "../Icon";
import { createDrawing } from "../resume/drawing";
import { MarkLayer } from "../resume/MarkLayer";
import type { Part } from "../resume/print-map";
import { ResumePane } from "../resume/ResumePane";
import { ChangePopover } from "../review/ChangePopover";
import { createReview, type Run } from "../review/create-review";
import { ReviewBar } from "../review/ReviewBar";
import { ImportDialog } from "./ImportDialog";
import { BasicsPane, ListPane, SummaryPane } from "./ProfilePanes";
import { sectionSpec } from "./sections";

/** A JSON copy: server function arguments must be plain JSON, and resumes hold undefined fields. */
const plain = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** How long typing pauses before the profile saves. */
export const SAVE_DELAY_MS = 800;
/** How long typing pauses before the preview prints again. */
export const PREVIEW_DELAY_MS = 300;
/** How long the preview points at an entry that just landed. */
const LANDED_MS = 1600;

const whatToCheck = ({ kind, rolesUnsure }: ImportPreview) => {
  if (kind === "json") return "";
  return rolesUnsure
    ? ". Check which names are roles and which companies."
    : ". Check each section.";
};

/** `typed`, an edit of `base`, on top of `latest`. */
const onTop = (base: ResumeSchema, typed: ResumeSchema, latest: ResumeSchema) => {
  const [was, mine, theirs] = [base, typed, latest].map((resume) => plain(resume));
  return merge(...([was, mine, theirs] as unknown as [Tree, Tree, Tree]));
};

type ProfileConflict = Extract<SaveResult, { reason: "conflict" }>;

/** How many of the profiles sent without an answer are kept. */
const KEPT = 5;

/** Whether what stands in the way of a save is only what this page sent before, in `lost`. */
const isOwn = ({ latest, clashes }: ProfileConflict, lost: ResumeSchema[]) => {
  const sent = lost.map(normalizeResume);
  return clashes.every(({ path }) =>
    sent.some((resume) => sameJson(valueAt(resume, path), valueAt(latest.resume, path)))
  );
};

/**
 * The profile in the section editor. Every edit saves on its own a moment later and the preview
 * prints it again. Saving says nothing while it works; a failure is a red toast that can try again. What
 * an agent or another tab changes comes in as it happens, under what is being typed; when both
 * changed the same thing, a dialog has both versions.
 */
export function ProfileEditor(props: { state: ProfileState }) {
  const first = untrack(() => props.state);
  // What the editor shows. It follows `loaded`, which changes only when someone else's changes
  // come in; saves don't touch it, so typing is never overwritten.
  const [loaded, setLoaded] = createSignal(first);
  const [resume, setResume] = createStore(() => structuredClone(loaded().resume));
  const [waiting, setWaiting] = createSignal(() => loaded().review);
  const [status, setStatus] = createSignal<AutosaveStatus>("saved");
  const [busy, setBusy] = createSignal(false);
  const [importing, setImporting] = createSignal(false);
  const [byHand, setByHand] = createSignal(untrack(startByHand));
  const [open, setOpen] = createSignal<string | null>(null);
  const [landed, setLanded] = createSignal<string | null>(null);
  /** What is open was clicked on the page, which stays where it is. */
  const [fromPage, setFromPage] = createSignal(false);
  const [printed, setPrinted] = createSignal<
    (PrintedPreview & { own: boolean; edition: number }) | null | undefined
  >(undefined);
  /** Counts the profiles that came in from elsewhere, to tell which one a print is of. */
  const [edition, setEdition] = createSignal(0);
  const unstarted = () => isUnstarted({ resume, review: waiting() });
  const conflict = createConflict<ProfileConflict>();
  const [params, setParams] = useSearchParams<{ sec?: string }>();
  let importButton: HTMLButtonElement | undefined;

  /** Where typing starts in an empty profile. */
  const focusName = () =>
    requestAnimationFrame(() =>
      (
        document.querySelector<HTMLElement>('[data-path="resume/basics/name"]') ??
        document.getElementById("pane-title")
      )?.focus()
    );
  /** After an import: the button or dialog that had focus is gone. */
  const focusTitle = () =>
    requestAnimationFrame(() => {
      if (focusIsAdrift()) document.getElementById("pane-title")?.focus();
    });

  // An empty profile starts on the first thing to do.
  onSettled(() => {
    if (untrack(startByHand)) {
      setStartByHand(false);
      focusName();
    } else if (untrack(unstarted)) importButton?.focus();
  });

  // The profile the server has, as this page last saw it. Saves send it so the server can tell
  // when someone else changed the profile meanwhile.
  let base = first.resume;
  /** What the editor shows, as it can be stored. */
  const typed = () => plain(withSavedLinks(snapshot(resume), base));

  // ── Preview ──────────────────────────────────────────────────────────────────────────────
  let previewTimer: ReturnType<typeof setTimeout> | undefined;
  let previewRun = 0;
  /** The person changed something since the last print. */
  let own = false;
  const drawing = createDrawing("profile", printed);
  /** Prints what the editor shows. */
  const printNow = async () => {
    clearTimeout(previewTimer);
    const run = ++previewRun;
    const of = untrack(edition);
    try {
      const next = await previewProfile(typed());
      if (run !== previewRun) return;
      setPrinted(next && { ...next, own, edition: of });
      own = false;
    } catch {
      // The pages on screen stay; the next edit tries again.
    }
  };
  const printSoon = () => {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(() => void printNow(), PREVIEW_DELAY_MS);
  };

  // ── Saving ───────────────────────────────────────────────────────────────────────────────
  const sayFailed = failedSaveToast(
    "Couldn’t save your last change. It’s only in this tab for now.",
    () => void saver.flush()
  );

  /** The review under way. A save waits for it, so that it goes on top of what the review left. */
  let reviewing: Promise<void> | undefined;

  /** The profiles sent without an answer. They may be saved all the same. */
  let unanswered: ResumeSchema[] = [];
  const save = async (): Promise<SaveOutcome> => {
    await reviewing;
    const sent = typed();
    const lost = unanswered;
    unanswered = [...lost, sent].slice(-KEPT);
    const result = await saveProfileEdit(plain(base), sent);
    unanswered = [];
    if (result.ok) {
      // What someone else changed, and what this answered of an agent's changes, is for the next
      // check to bring.
      base = result.merged ? sent : result.resume;
      wrote();
      void check();
      return "saved";
    }
    if (result.reason === "invalid") {
      unanswered = lost;
      return { refused: result.message };
    }
    if (isOwn(result, lost)) {
      putOnTop(result, "yours");
      return save();
    }
    conflict.ask(result);
    return "conflict";
  };
  const saver = createAutosave({
    delay: SAVE_DELAY_MS,
    onStatus: (next, refused) => {
      setStatus(next);
      sayFailed(next, refused);
    },
    save,
  });

  /** Puts `state` in the editor. */
  const put = (state: ProfileState) => {
    inPlace(() => {
      setLoaded(state);
      setEdition((count) => count + 1);
    });
    // Not at once: called from an effect, the editor's copy holds `state` only once it is over.
    printSoon();
  };

  /** The profile `state` was read from: the field the person is in keeps its text in `state`. */
  const stored = (state: ProfileState) => withSavedLinks(state.resume, base);

  const show = (state: ProfileState) => {
    base = stored(state);
    unanswered = [];
    saver.reset();
    put(state);
  };

  /** `shows` false: what is being edited stays where it is on the page, so it needn't be found. */
  const edit = (change: (draft: ResumeSchema) => void, shows = true) => {
    setResume((draft) => {
      change(draft);
    });
    saver.changed();
    conflict.remind();
    if (shows) own = true;
    printSoon();
  };

  // What an agent or another tab changed. It comes only while nothing here is unsaved.
  createEffect(
    () => props.state,
    (state) => {
      if (state === first) return;
      if (sameJson(stored(state), base)) setWaiting(state.review);
      else show(state);
    }
  );
  // A preview that failed because the server stopped prints once it is back.
  createEffect(stopped, (start, before) => {
    if (before && !start) void printNow();
  });

  onSettled(() => {
    void printNow();
    const done = keepUnsaved({
      pending: saver.pending,
      save: () => {
        conflict.open();
        return saver.flush();
      },
      refused: saver.refused,
    });
    return () => {
      done();
      clearTimeout(previewTimer);
      previewRun++;
      saver.dispose();
    };
  });

  // ── Conflicts ────────────────────────────────────────────────────────────────────────────
  /** Shows both sides' changes, with one side's version of what both changed. */
  const putOnTop = ({ latest, clashes }: ProfileConflict, keep: "yours" | "theirs") => {
    let next = onTop(base, snapshot(resume), latest.resume).merged;
    if (keep === "theirs") {
      const paths = clashes.map(({ path }) => path);
      next = carry(paths, plain(latest.resume) as unknown as Tree, next);
    }
    base = latest.resume;
    put({ ...latest, resume: next as unknown as ResumeSchema });
  };

  const settle = (keep: "yours" | "theirs") => {
    const asked = conflict.settle();
    if (!asked) return;
    putOnTop(asked, keep);
    void saver.retry();
  };

  // ── What agents changed ──────────────────────────────────────────────────────────────────
  /**
   * Shows the profile a write left, with what was typed meanwhile on top, for the next save. When
   * someone else changed what is being typed, that save asks; when they changed the field the person
   * is in, the next check for changes brings it once they have left it.
   */
  const showUnder = (state: ProfileState) => {
    const { merged, clashes } = onTop(base, snapshot(resume), state.resume);
    const next = { ...state, resume: merged as unknown as ResumeSchema };
    if (clashes.length > 0 || keepField(next) !== next) {
      inPlace(() => setWaiting(state.review));
    } else if (saver.pending()) {
      base = state.resume;
      put(next);
    } else show(state);
  };

  /** Saves what is typed. False when it couldn't: that has said so, and its answer comes first. */
  const saveTyped = async () => {
    await saver.flush();
    return !saver.pending() || status() === "unsaved";
  };

  const download = async () => {
    if (!(await saveTyped())) return conflict.open();
    // A message says why there is nothing to download yet.
    const { message } = validateResumeForExport(typed());
    if (message) toast(message, { tone: "error" });
    else await startDownload(null);
  };

  /** Saves what is typed, runs a write, then shows the profile it left. */
  const run: Run = async (work) => {
    if (!(await saveTyped())) return null;
    const { promise, resolve } = Promise.withResolvers<void>();
    reviewing = promise;
    setBusy(true);
    try {
      const result = await work();
      wrote();
      if (!result.ok) toast(result.error, { tone: "error" });
      showUnder(await getProfileState());
      return result.ok ? result.value : null;
    } catch {
      toast(UNREACHABLE, { tone: "error" });
      return null;
    } finally {
      setBusy(false);
      reviewing = undefined;
      resolve();
    }
  };

  /** The pages on screen are of the profile the changes are in. */
  const drawn = () => {
    const print = printed();
    return drawing.failed() || (print?.edition === edition() && drawing.of()?.pdf === print.pdf);
  };
  const review = createReview({
    target: () => ({ kind: "profile" }),
    items: waiting,
    placeOf: ({ spot }) => {
      if (!spot || printed() === null) return null;
      return drawing.map()?.place(spot) ?? (drawn() ? null : undefined);
    },
    busy,
    drawn,
    run,
    // Under 64rem the pages lie over the form, which can't take focus then.
    home: () =>
      document.querySelector<HTMLElement>("[data-preview-open] .section-editor__close") ??
      document.getElementById("pane-title"),
  });
  const left = createMemo(() => textLeft(drawing.pages().flatMap((page) => page.runs)));

  // ── Import ───────────────────────────────────────────────────────────────────────────────
  /** What the last read file held, when it was for an empty profile that isn't empty any more. */
  const [taken, setTaken] = createSignal<ImportPreview | null>(null);
  /** A file from the first-run screen that hasn't been imported yet. */
  const [unchecked, setUnchecked] = createSignal<ImportPreview | null>(null);
  createEffect(uncheckedImport, (preview) => {
    if (!preview) return;
    setUncheckedImport(null);
    setUnchecked(preview);
  });

  /** Says what an import came to, or asks again. True once the profile is what the file holds. */
  const finishImport = (preview: ImportPreview, result: ImportResult, replaced = false) => {
    if (!result.ok) {
      if (result.reason === "taken") setTaken(preview);
      else toast(result.message, { tone: "error" });
      return false;
    }
    setByHand(false);
    const { changeId } = result;
    if (!changeId) {
      toast(`Your profile already matches ${preview.fileName}`);
      return true;
    }
    toast(
      replaced
        ? `Replaced your profile with ${preview.fileName}`
        : `Imported ${preview.fileName}${whatToCheck(preview)}`,
      {
        duration: 0,
        action: { label: "Undo", run: () => void run(() => undoLoggedChange(changeId)) },
      }
    );
    return true;
  };

  const confirmImport = async (preview: ImportPreview, replaces: boolean) => {
    try {
      if (!(await saveTyped())) {
        conflict.open();
        return false;
      }
      const result = await importProfileFile(plain(preview.resume), preview.fileName, replaces);
      wrote();
      if (result.ok) show(result);
      else if (result.reason === "taken") showUnder(await getProfileState());
      const done = finishImport(preview, result, replaces);
      if (done) focusTitle();
      return done;
    } catch {
      toast("Couldn’t import that file. Try again.", { tone: "error" });
      return false;
    }
  };

  /** Finishes the first-run screen's import. The person may have been typing here since. */
  const land = async ({ preview, result }: SentImport) => {
    setSentImport(null);
    wrote();
    await getProfileState().then(showUnder, () => {});
    if (finishImport(preview, result)) focusTitle();
  };
  createEffect(sentImport, (sent) => {
    if (sent) void land(sent);
  });

  // ── Sections ─────────────────────────────────────────────────────────────────────────────
  const current = () => {
    const key = params.sec;
    if (key === "basics" || key === "summary") return key;
    return key && sectionSpec(key) ? key : "basics";
  };
  const changed = (key: string) => review.items().some((item) => item.section === key);
  const nameOf = (key: ResumeSectionKey) => sectionSpec(key)?.title ?? "Summary";
  const filled = (key: ResumeSectionKey) =>
    key === "summary" ? Boolean(resume.basics.summary?.trim()) : Boolean(resume[key]?.length);
  /**
   * The sections the sidebar lists, in the order they print: those with something in them, the one
   * that is open, so that it stays put while it is filled or emptied, and those with a change
   * waiting. The rest are under "Add section", and keep their place in the order.
   */
  const order = createMemo(() =>
    profileSectionOrder(resume).filter((key) => filled(key) || key === current() || changed(key))
  );
  const listed = (key: string | null) =>
    key === "basics" || order().some((section) => section === key);

  const openSection = (key: string) =>
    setParams({ sec: key === "basics" ? undefined : key }, { replace: true, scroll: false });
  const openEntry = (id: string | null) => {
    setFromPage(false);
    setOpen(id);
  };
  const select = (key: string) => {
    openEntry(null);
    openSection(key);
  };

  /** Opens what was clicked on the page: a section, an entry, or an entry at one of its lines. */
  const openPart = ({ section, item, line }: Part) => {
    setFromPage(true);
    setLanded(null);
    setOpen(item ?? null);
    if (current() !== section) openSection(section);
    const field = (path: string) =>
      document.querySelector<HTMLElement>(`[data-path="${CSS.escape(`resume/${path}`)}"]`);
    goTo(() => {
      if (current() !== section) return null;
      if (!item) {
        const focus =
          section === "summary" ? field("basics/summary") : document.getElementById("pane-title");
        return focus && { focus };
      }
      const row = document.getElementById(`row-${item}`);
      if (!row?.classList.contains("entry-row--open")) return null;
      // A list such as an entry's courses is a line by the name of its field.
      const list = line?.startsWith(`${item}:`) && line.slice(item.length + 1);
      const text = line && field(`${section}/${item}/${list || `highlights/${line}/text`}`);
      if (text) return { focus: text, show: text, middle: true };
      const focus = row.querySelector<HTMLElement>(".entry-row__button");
      return focus && { focus, show: row };
    });
  };

  const sections = createMemo((): EditorSection[] => [
    { key: "basics", label: "Basics", changed: changed("basics"), fixed: true },
    ...order().map((key) => ({ key, label: nameOf(key), changed: changed(key) })),
  ]);
  const unlisted = () =>
    profileSectionOrder(resume)
      .filter((key) => !listed(key))
      .map((key) => ({ key, label: nameOf(key) }));

  const move = (key: string, to: number) => {
    const shown = order();
    const next = moveSection(profileSectionOrder(resume), shown, key as ResumeSectionKey, to);
    if (!next) return;
    // The page redraws where it is: nothing of what is being edited went anywhere.
    edit((draft) => {
      draft.sectionOrder = next;
    }, false);
  };

  /** A section from "Add section" opens ready to type. */
  const add = (key: string) => {
    goTo(() => {
      if (current() !== key) return null;
      const pane = document.querySelector<HTMLElement>(".pane--main");
      if (key === "summary") {
        const box = pane?.querySelector<HTMLElement>('[data-path="resume/basics/summary"]');
        return box ? { focus: box } : null;
      }
      const button = pane?.querySelector<HTMLElement>("[data-add-entry]");
      return button ? { focus: button, act: () => button.click() } : null;
    });
  };

  const markLanded = (id: string) => {
    setFromPage(false);
    setLanded(id);
    setTimeout(() => setLanded((now) => (now === id ? null : now)), LANDED_MS);
  };

  const target = () => ({ section: current(), item: open() ?? landed(), still: fromPage() });
  const waits = () => review.items().length > 0;
  const previewButton = () => {
    if (waits()) {
      const steps = review.known() ? review.steps().length : 0;
      return steps > 0 ? `Review ${plural(steps, "change")}` : "Review changes";
    }
    const p = printed();
    return p ? `Preview · ${plural(p.pages, "page")}` : "Preview";
  };

  return (
    <>
      <Show
        when={!unstarted() || byHand()}
        fallback={
          <>
            <Bar title="Start your profile" level={1} wrap />
            <div ref={arrive} class="pane-body profile-start">
              <p class="profile-start__text">
                Your profile is your whole career. Each application takes what it needs from it.
              </p>
              <div class="profile-start__actions">
                <Button
                  ref={(element: HTMLButtonElement) => {
                    importButton = element;
                  }}
                  variant="primary"
                  onClick={() => setImporting(true)}
                >
                  <Icon name="upload" />
                  Import a resume
                </Button>
                <Button
                  onClick={() => {
                    setByHand(true);
                    focusName();
                  }}
                >
                  Fill it in by hand
                </Button>
              </div>
            </div>
          </>
        }
      >
        <SectionEditor
          label="Profile sections"
          head={
            <Bar title="Profile" level={1}>
              <SectionMenu
                items={[
                  { label: "Download PDF", onSelect: () => void download() },
                  { label: "Import a resume", onSelect: () => setImporting(true) },
                ]}
              />
            </Bar>
          }
          sections={sections()}
          current={current()}
          onSelect={select}
          onMove={move}
          add={unlisted()}
          onAdd={add}
          previewButton={previewButton()}
          previewWaits={waits()}
          onPreview={() => {
            if (waits() && !review.begun()) review.start();
          }}
          preview={
            <>
              <ResumePane
                drawing={drawing}
                label="Your profile as it prints"
                target={target()}
                onOpen={openPart}
                nothing={printed() === null}
                emptyText="Add your name to see the page."
                bar={
                  <Show when={printed()}>
                    {(print) => (
                      <span class="preview__status">{plural(print().pages, "page")}</span>
                    )}
                  </Show>
                }
                over={<ReviewBar review={review} />}
                marks={(page) => <MarkLayer page={page} textLeft={left()} review={review} />}
              />
              {/* In the pane, which is a dialog of its own on a smaller screen. */}
              <ChangePopover review={review} />
            </>
          }
        >
          <Show when={current() === "basics"}>
            <BasicsPane resume={resume} edit={edit} />
          </Show>
          <Show when={current() === "summary"}>
            <SummaryPane resume={resume} edit={edit} />
          </Show>
          <Show when={sectionSpec(current())} keyed>
            {(spec) => (
              <ListPane
                spec={spec}
                resume={resume}
                edit={edit}
                open={open()}
                onOpen={openEntry}
                onLanded={markLanded}
                waiting={(id) =>
                  review.items().flatMap(({ path }) => (path[1] === id ? [path[2] ?? ""] : []))
                }
              />
            )}
          </Show>
        </SectionEditor>
      </Show>

      <ImportDialog
        open={importing() || taken() !== null || unchecked() !== null}
        replaces={taken() !== null || !unstarted()}
        taken={taken()}
        read={unchecked()}
        onClose={() => {
          setImporting(false);
          setTaken(null);
          setUnchecked(null);
        }}
        onConfirm={confirmImport}
      />

      <ConflictDialog conflict={conflict} onSettle={settle} />
    </>
  );
}
