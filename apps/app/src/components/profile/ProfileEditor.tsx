import { useSearchParams } from "@solidjs/router";
import { profileSectionOrder, type ResumeSchema, type ResumeSectionKey } from "@tailory/core";
import {
  createEffect,
  createMemo,
  createSignal,
  createStore,
  flush,
  onSettled,
  Show,
  snapshot,
} from "solid-js";

import { type AutosaveStatus, createAutosave } from "../../lib/autosave";
import { carry, diff, type Tree } from "../../lib/edits";
import type { ImportPreview } from "../../lib/import/import-file";
import { dismissToast, toast } from "../../lib/toast";
import {
  getProfileState,
  importProfileFile,
  previewProfile,
  saveProfileEdit,
} from "../../server/profile-functions";
import type { ProfileState } from "../../server/profile-page";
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
 * prints it again. Saving says nothing while it works; a failure is a red toast with Retry, and
 * a change made elsewhere meanwhile asks whether to load it or keep this version.
 */
export function ProfileEditor(props: { initial: ProfileState }) {
  // What the editor shows. It follows `loaded`, which changes only when the whole profile is
  // replaced (import, undo, reload); saves don't touch it, so typing is never overwritten.
  const [loaded, setLoaded] = createSignal(() => props.initial);
  const [resume, setResume] = createStore(() => structuredClone(loaded().resume));
  const [waiting, setWaiting] = createSignal(() => loaded().review);
  const [status, setStatus] = createSignal<AutosaveStatus>("saved");
  const [busy, setBusy] = createSignal(false);
  const [importing, setImporting] = createSignal(false);
  const [byHand, setByHand] = createSignal(false);
  const [open, setOpen] = createSignal<string | null>(null);
  const [landed, setLanded] = createSignal<string | null>(null);
  const [printed, setPrinted] = createSignal<PrintedPreview | null | undefined>(undefined);
  // Escape on the conflict question puts it aside; a toast brings it back.
  const [conflictAside, setConflictAside] = createSignal(false);
  const [params, setParams] = useSearchParams<{ sec?: string }>();

  // The profile the server has, as this page last saw it. Saves send it so the server can tell
  // when someone else changed the profile meanwhile.
  let base: ResumeSchema | undefined;
  const currentBase = () => base ?? props.initial.resume;

  // ── Preview ──────────────────────────────────────────────────────────────────────────────
  let previewTimer: ReturnType<typeof setTimeout> | undefined;
  let previewRun = 0;
  /** Prints `from`, or what the editor shows now. */
  const printNow = async (from?: ResumeSchema) => {
    clearTimeout(previewTimer);
    const run = ++previewRun;
    try {
      const next = await previewProfile(plain(from ?? snapshot(resume)));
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
  let errorToast: number | null = null;
  const onStatus = (next: AutosaveStatus) => {
    const before = status();
    setStatus(next);
    if (next === "error" && before !== "error") {
      errorToast = toast("Couldn’t save your last change. It’s only in this tab for now.", {
        tone: "error",
        action: { label: "Retry", run: () => void saver.flush() },
      });
    }
    if (next === "conflict") setConflictAside(false);
    if (next === "saved" && errorToast !== null) {
      dismissToast(errorToast);
      errorToast = null;
    }
  };

  /** The review under way. A save waits for it, so that it goes on top of what the review left. */
  let reviewing: Promise<void> | undefined;

  const saver = createAutosave({
    delay: SAVE_DELAY_MS,
    onStatus,
    save: async () => {
      await reviewing;
      const result = await saveProfileEdit(plain(currentBase()), plain(snapshot(resume)));
      if (result.ok) {
        base = result.resume;
        // Writing over an agent's change answers it.
        setWaiting(result.review);
        return "saved";
      }
      if (result.reason === "invalid") {
        toast(result.message, { tone: "error" });
        return "failed";
      }
      return "conflict";
    },
  });

  const show = (state: ProfileState) => {
    base = state.resume;
    saver.reset();
    setLoaded(() => state);
    // The store follows `loaded` at the next flush; print what came back.
    void printNow(state.resume);
  };

  const edit: Edit = (change) => {
    setResume((draft) => {
      change(draft);
    });
    saver.changed();
    printSoon();
  };

  onSettled(() => {
    void printNow();
    // "Import a resume" on the first-run screen links to /profile?import.
    if (new URLSearchParams(window.location.search).has("import")) setImporting(true);
    const warn = (event: BeforeUnloadEvent) => {
      if (saver.pending()) event.preventDefault();
    };
    const hide = () => {
      if (document.visibilityState === "hidden") void saver.flush();
    };
    window.addEventListener("beforeunload", warn);
    document.addEventListener("visibilitychange", hide);
    return () => {
      window.removeEventListener("beforeunload", warn);
      document.removeEventListener("visibilitychange", hide);
      clearTimeout(previewTimer);
      previewRun++;
      void saver.flush();
      saver.dispose();
    };
  });

  // ── Conflicts ────────────────────────────────────────────────────────────────────────────
  const loadLatest = async () => {
    setBusy(true);
    try {
      show(await getProfileState());
    } catch {
      toast("Couldn’t load the latest profile. Try again.", { tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  // Keep this page's edits over the other change: save them on top of the latest profile.
  const keepMine = async () => {
    setBusy(true);
    try {
      const latest = await getProfileState();
      base = latest.resume;
      await saver.retry();
    } catch {
      toast("Couldn’t save your version. Try again.", { tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  // ── What agents changed ──────────────────────────────────────────────────────────────────
  /** Shows the profile a write left, with what was typed meanwhile on top, for the next save. */
  const showUnder = (state: ProfileState) => {
    if (!saver.pending()) {
      show(state);
      return;
    }
    const typed = plain(snapshot(resume)) as unknown as Tree;
    const paths = diff(plain(currentBase()), typed).map((change) => change.path);
    const next = carry(paths, typed, state.resume as unknown as Tree) as unknown as ResumeSchema;
    base = state.resume;
    setLoaded(() => ({ ...state, resume: next }));
    flush();
    void printNow(next);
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
      toast("Couldn’t reach Tailory. Check that it’s running and try again.", { tone: "error" });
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
        </SectionEditor>
      </Show>

      <ChangePopover review={review} />

      <ImportDialog
        open={importing()}
        onClose={() => setImporting(false)}
        onConfirm={confirmImport}
      />

      <Dialog
        open={status() === "conflict" && !conflictAside()}
        onClose={() => {
          setConflictAside(true);
          toast("Your profile changed somewhere else. Your edits aren’t saved.", {
            tone: "error",
            action: { label: "Choose", run: () => setConflictAside(false) },
          });
        }}
        title="Your profile changed somewhere else"
        size="small"
        footer={
          <>
            <Button disabled={busy()} onClick={() => void keepMine()}>
              Keep my version
            </Button>
            <Button variant="primary" disabled={busy()} onClick={() => void loadLatest()}>
              Load the latest
            </Button>
          </>
        }
      >
        <p>
          Your agent, or Tailory in another tab, changed it while you were editing here. Load the
          latest to drop your edits since the last save, or keep your version to replace that
          change.
        </p>
      </Dialog>
    </>
  );
}
