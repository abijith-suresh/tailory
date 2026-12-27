import { useSearchParams } from "@solidjs/router";
import { profileSectionOrder, type ResumeSchema, type ResumeSectionKey } from "@tailory/core";
import {
  createEffect,
  createMemo,
  createSignal,
  createStore,
  For,
  onSettled,
  Show,
  snapshot,
  untrack,
} from "solid-js";

import { type AutosaveStatus, createAutosave } from "../../lib/autosave";
import { carry, merge, sameJson, type Tree } from "../../lib/edits";
import { changesField, inPlace } from "../../lib/focus";
import type { ImportPreview } from "../../lib/import/import-file";
import { check, stopped } from "../../lib/live";
import { listWords, sentence } from "../../lib/review";
import { failedSaveToast, toast, UNREACHABLE } from "../../lib/toast";
import { keepUnsaved } from "../../lib/unsaved";
import {
  getProfileState,
  importProfileFile,
  previewProfile,
  saveProfileEdit,
} from "../../server/profile-functions";
import type { ProfileState, SaveResult } from "../../server/profile-page";
import type { PrintedPreview } from "../../server/render";
import { undoLoggedChange } from "../../server/review-functions";
import { Button } from "../Button";
import { CopyButton } from "../CopyButton";
import { Dialog } from "../Dialog";
import { ResumePreview } from "../editor/ResumePreview";
import { type EditorSection, flipSections, SectionEditor } from "../editor/SectionEditor";
import { Icon } from "../Icon";
import { ChangePopover } from "../review/ChangePopover";
import { createReview, type Run } from "../review/create-review";
import { ReviewBar } from "../review/ReviewBar";
import { ImportDialog } from "./ImportDialog";
import { BasicsPane, type Edit, ListPane, type SectionMoves, SummaryPane } from "./ProfilePanes";
import { isProfileSection, OPTIONAL_SECTIONS, SECTIONS, sectionSpec } from "./sections";

/** A JSON copy: server function arguments must be plain JSON, and resumes hold undefined fields. */
const plain = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** How long typing pauses before the profile saves. */
export const SAVE_DELAY_MS = 800;
/** How long typing pauses before the preview prints again. */
export const PREVIEW_DELAY_MS = 300;
/** How long the preview points at an entry that just landed. */
const LANDED_MS = 1600;

const AGENT_PROMPT = "Set up my Tailory profile from my resume.";

const pageCount = (pages: number) => `${pages} page${pages === 1 ? "" : "s"}`;

/** `typed`, an edit of `base`, on top of `latest`. */
const onTop = (base: ResumeSchema, typed: ResumeSchema, latest: ResumeSchema) => {
  const [was, mine, theirs] = [base, typed, latest].map((resume) => plain(resume));
  return merge(...([was, mine, theirs] as unknown as [Tree, Tree, Tree]));
};

type Conflict = Extract<SaveResult, { reason: "conflict" }>;

/** "Claude Code changed the headline too". */
const conflictTitle = (conflict: Conflict | null) => {
  const names = (conflict?.clashes ?? []).map(({ name }) => name);
  return `${conflict?.who} changed ${names.length > 2 ? `${names.length} of the same things` : listWords(names)} too`;
};

/** One side of a conflict, as the change popover shows a side of a change. */
function Version(props: { label: string; text: string | null }) {
  return (
    <div class="change-pop__was">
      <span class="change-pop__was-label">{props.label}</span>
      {props.text || "Nothing"}
    </div>
  );
}

/** A profile with nothing in it yet: no name, no summary, no entries. */
export const isEmptyProfile = (resume: ResumeSchema) =>
  !resume.basics.name?.trim() &&
  !resume.basics.summary?.trim() &&
  SECTIONS.every((spec) => (resume[spec.key]?.length ?? 0) === 0);

/**
 * The sections the sidebar lists, in the order they print: Basics first, then the profile's
 * section order. Publications, interests and references show only when they have entries.
 */
export const sidebarSections = (resume: ResumeSchema): ResumeSectionKey[] =>
  profileSectionOrder(resume).filter(
    (key) =>
      key === "summary" ||
      (isProfileSection(key) && (!OPTIONAL_SECTIONS.has(key) || (resume[key]?.length ?? 0) > 0))
  );

/**
 * The profile in the section editor. Every edit saves on its own a moment later and the preview
 * prints it again. Saving says nothing while it works; a failure is a red toast with Retry. What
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
  const [byHand, setByHand] = createSignal(false);
  const [open, setOpen] = createSignal<string | null>(null);
  const [landed, setLanded] = createSignal<string | null>(null);
  const [printed, setPrinted] = createSignal<PrintedPreview | null | undefined>(undefined);
  /** What stands in the way of a save. Escape puts the question aside; a toast brings it back. */
  const [conflict, setConflict] = createSignal<Conflict | null>(null);
  const [conflictAside, setConflictAside] = createSignal(false);
  const [params, setParams] = useSearchParams<{ sec?: string }>();

  // The profile the server has, as this page last saw it. Saves send it so the server can tell
  // when someone else changed the profile meanwhile.
  let base = first.resume;

  // ── Preview ──────────────────────────────────────────────────────────────────────────────
  let previewTimer: ReturnType<typeof setTimeout> | undefined;
  let previewRun = 0;
  /** Prints what the editor shows. */
  const printNow = async () => {
    clearTimeout(previewTimer);
    const run = ++previewRun;
    try {
      const next = await previewProfile(plain(snapshot(resume)));
      if (run === previewRun) setPrinted(next);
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

  const saver = createAutosave({
    delay: SAVE_DELAY_MS,
    onStatus: (next) => {
      setStatus(next);
      sayFailed(next);
    },
    save: async () => {
      await reviewing;
      const sent = plain(snapshot(resume));
      const result = await saveProfileEdit(plain(base), sent);
      if (result.ok) {
        // What someone else changed, and what this answered of an agent's changes, is for the next
        // check to bring.
        base = result.merged ? sent : result.resume;
        void check();
        return "saved";
      }
      if (result.reason === "invalid") {
        toast(result.message, { tone: "error" });
        return "failed";
      }
      setConflict(result);
      setConflictAside(false);
      return "conflict";
    },
  });

  /** Puts `state` in the editor. */
  const put = (state: ProfileState) => {
    inPlace(() => setLoaded(state));
    void printNow();
  };

  const show = (state: ProfileState) => {
    base = state.resume;
    saver.reset();
    put(state);
  };

  const edit: Edit = (change) => {
    setResume((draft) => {
      change(draft);
    });
    saver.changed();
    printSoon();
  };

  // What an agent or another tab changed. It comes only while nothing here is unsaved.
  createEffect(
    () => props.state,
    (state) => {
      if (state === first) return;
      if (sameJson(state.resume, base)) setWaiting(state.review);
      else show(state);
    }
  );
  // A preview that failed because the server stopped prints once it is back.
  createEffect(stopped, (start, before) => {
    if (before && !start) void printNow();
  });

  onSettled(() => {
    void printNow();
    // "Import a resume" on the first-run screen links to /profile?import.
    if (new URLSearchParams(window.location.search).has("import")) setImporting(true);
    const done = keepUnsaved({
      pending: saver.pending,
      save: () => {
        setConflictAside(false);
        return saver.flush();
      },
    });
    return () => {
      done();
      clearTimeout(previewTimer);
      previewRun++;
      saver.dispose();
    };
  });

  // ── Conflicts ────────────────────────────────────────────────────────────────────────────
  /** Saves again, with one side's version of what both changed. The rest of both stays. */
  const settle = (keep: "yours" | "theirs") => {
    const asked = conflict();
    if (!asked) return;
    const { latest, clashes } = asked;
    let next = onTop(base, snapshot(resume), latest.resume).merged;
    if (keep === "theirs") {
      const paths = clashes.map(({ path }) => path);
      next = carry(paths, plain(latest.resume) as unknown as Tree, next);
    }
    base = latest.resume;
    put({ ...latest, resume: next as unknown as ResumeSchema });
    setConflict(null);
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
    if (clashes.length > 0 || changesField({ resume: merged })) {
      inPlace(() => setWaiting(state.review));
    } else if (saver.pending()) {
      base = state.resume;
      put({ ...state, resume: merged as unknown as ResumeSchema });
    } else show(state);
  };

  /** Saves what is typed, runs a write, then shows the profile it left. */
  const run: Run = async (work) => {
    await saver.flush();
    // A save that failed has said so, and its answer comes first.
    if (saver.pending() && status() !== "unsaved") return null;
    const { promise, resolve } = Promise.withResolvers<void>();
    reviewing = promise;
    setBusy(true);
    try {
      const result = await work();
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

  const review = createReview({
    target: () => ({ kind: "profile" }),
    items: waiting,
    busy,
    run,
    home: () => document.getElementById("pane-title"),
  });

  // ── Import ───────────────────────────────────────────────────────────────────────────────
  const confirmImport = async (preview: ImportPreview) => {
    try {
      await saver.flush();
      const result = await importProfileFile(plain(preview.resume), preview.fileName);
      if (!result.ok) {
        toast(result.message, { tone: "error" });
        return false;
      }
      show(result);
      setByHand(false);
      const { changeId } = result;
      if (!changeId) {
        toast(`Your profile already matches ${preview.fileName}`);
        return true;
      }
      toast(`Replaced your profile with ${preview.fileName}`, {
        action: { label: "Undo", run: () => void run(() => undoLoggedChange(changeId)) },
      });
      return true;
    } catch {
      toast("Couldn’t import that file. Try again.", { tone: "error" });
      return false;
    }
  };

  // ── Sections ─────────────────────────────────────────────────────────────────────────────
  const order = createMemo(() => sidebarSections(resume));
  const listed = (key: string | null) =>
    key === "basics" || order().some((section) => section === key);
  const current = () => {
    const key = params.sec;
    if (key === "basics" || key === "summary") return key;
    return key && sectionSpec(key) ? key : "basics";
  };

  /** The changes in the section on screen, and those the sidebar has no section for. */
  const chips = () =>
    review.items().filter(({ section }) => section === current() || !listed(section));

  // The chips are drawn anew when one goes: focus that was on it finds its way back.
  createEffect(
    () => (review.open() ? null : chips()),
    (shown) => {
      if (shown) review.focus.restore();
    }
  );

  const select = (key: string) => {
    setOpen(null);
    setParams({ sec: key === "basics" ? undefined : key }, { replace: true, scroll: false });
    requestAnimationFrame(() => {
      const main = document.querySelector(".section-editor__main");
      if (main) main.scrollTop = 0;
    });
  };

  const changed = (key: string) => review.items().some((item) => item.section === key);
  const sections = createMemo((): EditorSection[] => [
    { key: "basics", label: "Basics", changed: changed("basics") },
    ...order().map((key) => {
      if (key === "summary") return { key, label: "Summary", changed: changed(key) };
      const spec = sectionSpec(key);
      return {
        key,
        changed: changed(key),
        label: spec?.title ?? key,
        count: (resume[key as keyof ResumeSchema] as unknown[] | undefined)?.length ?? 0,
      };
    }),
  ]);

  /** Moves a section up or down the page, among the sections the sidebar lists. */
  const moves = (key: ResumeSectionKey, label: string): SectionMoves => {
    const shown = order();
    const at = shown.indexOf(key);
    const swap = (other: ResumeSectionKey | undefined) =>
      other === undefined
        ? undefined
        : () =>
            void flipSections(() =>
              edit((draft) => {
                const full = profileSectionOrder(draft);
                const a = full.indexOf(key);
                const b = full.indexOf(other);
                [full[a], full[b]] = [full[b] as ResumeSectionKey, full[a] as ResumeSectionKey];
                draft.sectionOrder = full;
              })
            );
    return { label, up: swap(shown[at - 1]), down: swap(shown[at + 1]) };
  };

  const markLanded = (id: string) => {
    setLanded(id);
    setTimeout(() => setLanded((now) => (now === id ? null : now)), LANDED_MS);
  };

  const target = () => ({ section: current(), item: open() ?? landed() });
  const previewButton = () => {
    const p = printed();
    return p ? `Preview · ${pageCount(p.pages)}` : "Preview";
  };

  return (
    <>
      <Show
        when={!isEmptyProfile(resume) || byHand() || waiting().length > 0}
        fallback={
          <div class="profile-start">
            <h1 class="profile-start__title">Start your profile</h1>
            <p class="profile-start__text">
              Your profile is your whole career. Each application takes what it needs from it.
            </p>
            <Button
              variant="primary"
              class="profile-start__import"
              onClick={() => setImporting(true)}
            >
              <Icon name="upload" />
              Import a resume
            </Button>
            <div class="divider">or ask your agent</div>
            <div class="profile-start__prompt">
              <code>{AGENT_PROMPT}</code>
              <CopyButton text={AGENT_PROMPT} label="Copy the prompt" />
            </div>
            <Button variant="quiet" onClick={() => setByHand(true)}>
              Fill it in by hand
            </Button>
          </div>
        }
      >
        <SectionEditor
          label="Profile sections"
          head={<h1 class="section-editor__title">Profile</h1>}
          foot={
            <Button
              class="profile-import"
              onClick={() => setImporting(true)}
              aria-label="Import a resume"
            >
              <Icon name="upload" />
              <span class="profile-import__label">Import a resume</span>
            </Button>
          }
          sections={sections()}
          current={current()}
          onSelect={select}
          previewButton={previewButton()}
          preview={
            <ResumePreview
              preview={printed()}
              label="Your profile as it prints"
              target={target()}
              emptyText="Add your name to see the page."
              status={printed() ? pageCount((printed() as PrintedPreview).pages) : ""}
            />
          }
        >
          <div class="profile-review">
            <ReviewBar review={review} chips={chips()} />
          </div>
          <div class="profile-pane" data-still="">
            <Show when={current() === "basics"}>
              <BasicsPane resume={resume} edit={edit} />
            </Show>
            <Show when={current() === "summary"}>
              <SummaryPane resume={resume} edit={edit} moves={moves("summary", "Summary")} />
            </Show>
            <Show when={sectionSpec(current())} keyed>
              {(spec) => (
                <ListPane
                  spec={spec}
                  resume={resume}
                  edit={edit}
                  moves={moves(spec.key, spec.title)}
                  open={open()}
                  onOpen={setOpen}
                  onLanded={markLanded}
                />
              )}
            </Show>
          </div>
        </SectionEditor>
      </Show>

      <ChangePopover review={review} />

      <ImportDialog
        open={importing()}
        onClose={() => setImporting(false)}
        onConfirm={confirmImport}
      />

      <Dialog
        open={conflict() !== null && !conflictAside()}
        onClose={() => {
          setConflictAside(true);
          toast(`${conflictTitle(conflict())}. Your edits aren’t saved.`, {
            tone: "error",
            action: { label: "Choose", run: () => setConflictAside(false) },
          });
        }}
        title={conflictTitle(conflict())}
        size="small"
        footer={
          <>
            <Button onClick={() => settle("theirs")}>Use theirs</Button>
            <Button variant="primary" onClick={() => settle("yours")}>
              Use yours
            </Button>
          </>
        }
      >
        <For each={conflict()?.clashes ?? []}>
          {(clash) => (
            <section class="clash">
              <Show when={(conflict()?.clashes.length ?? 0) > 1}>
                <h3 class="clash__name">{sentence(clash.name)}</h3>
              </Show>
              <Version label="Yours" text={clash.yours} />
              <Version label="Theirs" text={clash.theirs} />
            </section>
          )}
        </For>
      </Dialog>
    </>
  );
}
