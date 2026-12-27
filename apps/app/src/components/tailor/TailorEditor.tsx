import { useSearchParams } from "@solidjs/router";
import {
  indexProfileItems,
  type ResumeSchema,
  type ResumeSectionKey,
  readProfileText,
  sameText,
  tidyWording,
  writeProfileText,
} from "@tailory/core";
import {
  createEffect,
  createMemo,
  createSignal,
  createStore,
  flush,
  onSettled,
  Show,
  snapshot,
  untrack,
} from "solid-js";

import { createEditQueue } from "../../lib/edit-queue";
import { sameJson } from "../../lib/edits";
import { stopped, wrote } from "../../lib/live";
import { play, prefersReducedMotion } from "../../lib/motion";
import { createSeen } from "../../lib/seen";
import { failedSaveToast, toast } from "../../lib/toast";
import { keepUnsaved } from "../../lib/unsaved";
import { changeApplication, getDownloadUrl } from "../../server/functions";
import type { ApplicationEditInput, WriteResult } from "../../server/pages";
import type { PrintedPreview } from "../../server/render";
import { previewTailored, saveRewordToProfile } from "../../server/tailor-functions";
import type { TailorPreview, TailorState } from "../../server/tailor-page";
import { Button } from "../Button";
import { ConflictDialog, createConflict } from "../ConflictDialog";
import { ResumePreview } from "../editor/ResumePreview";
import { type EditorSection, flipSections, SectionEditor } from "../editor/SectionEditor";
import { Icon } from "../Icon";
import type { SectionMoves } from "../profile/ProfilePanes";
import { isProfileSection, OPTIONAL_SECTIONS, sectionSpec } from "../profile/sections";
import { Segmented } from "../Segmented";
import { Switch } from "../Switch";
import { countdown, fitsText, overText, previewButtonText, readout } from "./fit";
import {
  JobPane,
  JobPeek,
  type TailorActions,
  TailorBasicsPane,
  TailorListPane,
  TailorSummaryPane,
} from "./TailorPanes";
import {
  findWording,
  hasContent,
  include,
  moveSection,
  placeText,
  reword,
  SUMMARY_KEY,
  type Tailoring,
} from "./tailoring";

/** A JSON copy: server function arguments must be plain JSON. */
const plain = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** How long typing in the job details pauses before they save. */
export const DETAILS_DELAY_MS = 800;
/** How long an edit pauses before the preview prints again. */
export const PREVIEW_DELAY_MS = 300;
/** How long the fit moment's count takes, from the first number to the last. */
const COUNT_MS = 900;

const PAGE_OPTIONS = [
  { value: "1", label: "1" },
  { value: "2", label: "2" },
  { value: "3", label: "3" },
] as const;

type JobField = "company" | "role" | "postingUrl" | "jobDescription";

/** A text typed here that an agent or another tab may have written too. */
type TextEdit =
  | { kind: "details"; field: JobField; text: string }
  | { kind: "wording"; itemId: string; field: string; text: string; toProfile: boolean };

/** One save: a text, or another edit to the application. */
type SaveEdit = TextEdit | { kind: "app"; edit: ApplicationEditInput };

const keyOf = (save: TextEdit) =>
  save.kind === "details" ? save.field : `${save.itemId}:${save.field}`;

const fromState = (state: TailorState): Tailoring => {
  const app = state.application;
  return {
    company: app.company,
    role: app.role,
    postingUrl: app.postingUrl ?? "",
    jobDescription: app.jobDescription ?? "",
    excluded: [...app.excluded],
    rewordings: app.rewordings.map((rewording) => ({ ...rewording })),
    sectionOrder: [...app.sectionOrder],
    pageTarget: app.pageTarget,
    autoFit: app.autoFit,
  };
};

/** What the preview prints from: the tailoring, saved or not. */
const draftOf = (tailoring: Tailoring) =>
  plain({
    excluded: tailoring.excluded,
    rewordings: tailoring.rewordings,
    sectionOrder: tailoring.sectionOrder,
    pageTarget: tailoring.pageTarget,
    autoFit: tailoring.autoFit,
  });

/** The profile's own text for a line Tailor can reword. */
const profileTextOf = (profile: ResumeSchema, itemId: string, field: string): string =>
  readProfileText(indexProfileItems(profile), itemId, field) ?? "";

const isWebAddress = (value: string) => !value.trim() || /^https?:\/\/\S+\.\S+/i.test(value.trim());

/**
 * One application in the section editor. Ticks keep or leave out entries, lines and contact
 * details; a line rewords in place; sections move up and down; the bar over the preview fits it
 * to a page count. Every edit shows at once and saves in the background, logged as yours, with a
 * red toast and Retry when a save fails.
 */
export function TailorEditor(props: { state: TailorState }) {
  const first = untrack(() => props.state);
  const id = first.application.id;
  const [profile, setProfile] = createStore(structuredClone(first.profile));
  const [tailoring, setTailoring] = createStore<Tailoring>(fromState(first));
  const [printed, setPrinted] = createSignal<TailorPreview | undefined>(undefined);
  const [open, setOpen] = createSignal<string | null>(null);
  const [jobOpen, setJobOpen] = createSignal(false);
  const [jobErrors, setJobErrors] = createSignal<Record<string, string>>({});
  // The fit moment: the number of lines over the readout shows while it counts down. Null when
  // it isn't playing.
  const [counting, setCounting] = createSignal<number | null>(null);
  const [fitting, setFitting] = createSignal(false);
  // The seam turns green after a fit, until the next edit.
  const [seam, setSeam] = createSignal(false);
  const [params, setParams] = useSearchParams<{ sec?: string }>();

  /** Changes the tailoring and applies it now, so what's read next is the new value. */
  const update = (change: (draft: Tailoring) => void) => {
    setTailoring((draft) => {
      change(draft);
    });
    flush();
  };

  // ── Preview ──────────────────────────────────────────────────────────────────────────────
  let previewTimer: ReturnType<typeof setTimeout> | undefined;
  let previewRun = 0;
  const printNow = async () => {
    clearTimeout(previewTimer);
    const run = ++previewRun;
    try {
      const next = await previewTailored(id, draftOf(snapshot(tailoring)));
      if (run === previewRun && next) setPrinted(next);
    } catch {
      // The pages on screen stay; the next edit tries again.
    }
  };
  const printSoon = () => {
    clearTimeout(previewTimer);
    // The fit moment prints for itself; an edit during it prints once it's done.
    previewTimer = setTimeout(() => (fitting() ? printSoon() : void printNow()), PREVIEW_DELAY_MS);
  };

  // ── Saving ───────────────────────────────────────────────────────────────────────────────
  let loaded = first;
  const texts = createSeen();
  /** The versions of a text that the person has seen, which saving `save` may write over. */
  const seenOf = (save: TextEdit) => {
    const { application } = loaded;
    if (save.kind === "details") return texts.of(save.field, application[save.field] ?? "");
    const { itemId, field } = save;
    const profileText = profileTextOf(profile, itemId, field);
    const own = findWording(application.rewordings, itemId, field);
    const seen = texts.of(keyOf(save), own?.text ?? profileText);
    // Saving to the profile writes over the words there too, which show under the box.
    return save.toProfile ? [profileText, ...seen] : seen;
  };
  /** The line whose words are being typed. They are sent when its box closes. */
  let typing: { itemId: string; field: string } | null = null;

  const sendEdit = (save: SaveEdit): Promise<WriteResult<unknown>> => {
    if (save.kind === "app") return changeApplication(id, save.edit);
    const seen = seenOf(save);
    texts.add(keyOf(save), save.text);
    const { field, text } = save;
    if (save.kind === "details") {
      return changeApplication(id, { type: "details", [field]: text, seen: { [field]: seen } });
    }
    const line = { itemId: save.itemId, field, text, seen };
    return save.toProfile
      ? saveRewordToProfile(id, line)
      : changeApplication(id, { type: "reword", ...line });
  };

  const conflict = createConflict();
  /** The edit the conflict is about. */
  let clashed: TextEdit | undefined;

  const queue = createEditQueue<SaveEdit>({
    send: async (save) => {
      const result = await sendEdit(save);
      if (result.ok) return "saved";
      if (save.kind === "app" || !result.conflict) return { refused: result.error };
      clashed = save;
      conflict.ask(result.conflict);
      return "conflict";
    },
    onStatus: failedSaveToast(
      "Couldn’t save your last change. It’s only in this tab for now.",
      () => queue.retry()
    ),
    onSaved: (save) => {
      wrote();
      if (save.kind === "app") return;
      texts.settle(keyOf(save), save.text);
      if (save.kind === "details" || !save.toProfile) return;
      // The profile has the words now; the application no longer needs its own.
      setProfile((draft) => {
        writeProfileText(draft, save.itemId, save.field, save.text);
      });
      update((draft) => {
        draft.rewordings = draft.rewordings.filter(
          (r) => !(r.itemId === save.itemId && r.field === save.field)
        );
      });
      printSoon();
    },
  });

  const save = (key: string, edit: SaveEdit) => queue.push(key, edit);
  const saveText = (edit: TextEdit) => queue.push(keyOf(edit), edit);
  const edited = () => {
    setSeam(false);
    printSoon();
  };

  /** Saves again, with one side's version of what both changed. */
  const settle = (keep: "yours" | "theirs") => {
    const text = conflict.settle()?.clashes[0]?.theirs ?? "";
    const save = clashed;
    if (!save) return;
    // A save to the profile too can clash with the words in either place, so it needs both.
    if (save.kind === "wording" && save.toProfile) texts.add(keyOf(save), text);
    else texts.settle(keyOf(save), text);
    if (keep === "theirs") {
      queue.drop(keyOf(save));
      update((draft) => {
        if (save.kind === "details") draft[save.field] = text;
        else {
          const { itemId, field } = save;
          const profileText = profileTextOf(profile, itemId, field);
          draft.rewordings = reword(draft.rewordings, itemId, field, text, profileText);
        }
      });
      edited();
    }
    void queue.retry();
  };

  // ── Tailoring ────────────────────────────────────────────────────────────────────────────
  const actions: TailorActions = {
    setIncluded(itemId, included) {
      update((draft) => {
        draft.excluded = include(draft.excluded, itemId, included);
      });
      save(`include:${itemId}`, { kind: "app", edit: { type: "include", itemId, included } });
      edited();
    },
    setWording(itemId, field, text) {
      typing = { itemId, field };
      const profileText = profileTextOf(profile, itemId, field);
      update((draft) => {
        draft.rewordings = reword(draft.rewordings, itemId, field, text, profileText, true);
      });
      edited();
    },
    commitWording(itemId, field, toProfile) {
      const wasTyped = typing !== null;
      typing = null;
      const profileText = profileTextOf(profile, itemId, field);
      const typed = findWording(tailoring.rewordings, itemId, field)?.text;
      const item = indexProfileItems(profile).get(itemId);
      const wording = tidyWording(item, typed ?? profileText);
      if (typed !== undefined) {
        update((draft) => {
          draft.rewordings = reword(draft.rewordings, itemId, field, wording, profileText);
        });
      }
      const isNew = Boolean(wording.trim()) && !sameText(wording, profileText);
      if (!wasTyped && !(toProfile && isNew)) return;
      saveText({ kind: "wording", itemId, field, text: wording, toProfile: toProfile && isNew });
    },
  };

  // Job details save a moment after typing stops, each field as one change.
  const jobTimers = new Map<JobField, ReturnType<typeof setTimeout>>();
  const saveJobField = (field: JobField) => {
    jobTimers.delete(field);
    const value = tailoring[field];
    saveText({ kind: "details", field, text: field === "postingUrl" ? value.trim() : value });
  };
  const changeJob = (field: JobField, value: string) => {
    update((draft) => {
      draft[field] = value;
    });
    const problem =
      (field === "company" || field === "role") && !value.trim()
        ? `${field === "company" ? "Company" : "Role"} is needed`
        : field === "postingUrl" && !isWebAddress(value)
          ? "Enter a web address"
          : "";
    setJobErrors((errors) => {
      const next = { ...errors };
      if (problem) next[field] = problem;
      else delete next[field];
      return next;
    });
    clearTimeout(jobTimers.get(field));
    jobTimers.delete(field);
    if (!problem)
      jobTimers.set(
        field,
        setTimeout(() => saveJobField(field), DETAILS_DELAY_MS)
      );
  };
  const flushJob = () => {
    for (const [field, timer] of [...jobTimers]) {
      clearTimeout(timer);
      saveJobField(field);
    }
  };

  // ── Sections ─────────────────────────────────────────────────────────────────────────────
  /** Sections with something to print from the profile. A move steps over the others. */
  const printable = (key: ResumeSectionKey) =>
    key === "summary"
      ? Boolean(profile.basics.summary?.trim() || profile.basics.label?.trim())
      : hasContent(profile, key);

  const order = createMemo(() =>
    tailoring.sectionOrder.filter(
      (key) =>
        key === "summary" ||
        (isProfileSection(key) && (!OPTIONAL_SECTIONS.has(key) || hasContent(profile, key)))
    )
  );

  const entriesIn = (key: ResumeSectionKey) =>
    ((profile[key as keyof ResumeSchema] as { id: string }[] | undefined) ?? []).map((e) => e.id);

  const keptOf = (key: ResumeSectionKey) => {
    const ids = entriesIn(key);
    return {
      kept: ids.filter((entry) => !tailoring.excluded.includes(entry)).length,
      total: ids.length,
    };
  };

  const sections = createMemo((): EditorSection[] => [
    { key: "job", label: "Job" },
    { key: "basics", label: "Basics" },
    ...order().map((key) => {
      if (key === "summary") {
        return {
          key,
          label: "Summary",
          count: tailoring.excluded.includes(SUMMARY_KEY) ? "Out" : undefined,
        };
      }
      const { kept, total } = keptOf(key);
      return {
        key,
        label: sectionSpec(key)?.title ?? key,
        count: total === 0 ? 0 : `${kept}/${total}`,
      };
    }),
  ]);

  const current = () => {
    const key = params.sec;
    if (key === "job" || key === "basics" || key === "summary") return key;
    if (key && sectionSpec(key)) return key;
    return hasContent(profile, "work") ? "work" : "basics";
  };

  const select = (key: string) => {
    setOpen(null);
    setParams({ sec: key }, { replace: true, scroll: false });
    requestAnimationFrame(() => {
      const main = document.querySelector(".section-editor__main");
      if (main) main.scrollTop = 0;
    });
  };

  const moves = (key: ResumeSectionKey, label: string): SectionMoves => {
    const go = (direction: -1 | 1) => {
      const next = moveSection(tailoring.sectionOrder, key, direction, printable);
      return next
        ? () => {
            void flipSections(() =>
              update((draft) => {
                draft.sectionOrder = next;
              })
            );
            save(`move:${key}:${Date.now()}`, {
              kind: "app",
              edit: {
                type: "move-section",
                section: key,
                above: next[next.indexOf(key) + 1] ?? null,
              },
            });
            edited();
          }
        : undefined;
    };
    return { label, up: go(-1), down: go(1) };
  };

  /** "3 of 4 kept · First section on the page". */
  const subOf = (key: ResumeSectionKey) => {
    const place = tailoring.sectionOrder.filter(printable).indexOf(key) + 1;
    const where = place > 0 ? placeText(place) : "";
    if (key === "summary") return where;
    const { kept, total } = keptOf(key);
    return total > 0 ? `${kept} of ${total} kept · ${where}` : "";
  };

  // ── Fitting ──────────────────────────────────────────────────────────────────────────────
  let momentRun = 0;
  let momentTimer: ReturnType<typeof setTimeout> | undefined;
  const wait = (ms: number) =>
    new Promise<void>((resolve) => {
      momentTimer = setTimeout(resolve, ms);
    });

  /** Brings the cut line on the preview into view, if there is one. */
  const showCut = (smooth: boolean) => {
    const scroller = document.querySelector<HTMLElement>(".preview__scroll");
    const cut = scroller?.querySelector<HTMLElement>(".tailor-cut");
    if (!scroller || !cut) return false;
    const top =
      cut.getBoundingClientRect().top -
      scroller.getBoundingClientRect().top +
      scroller.scrollTop -
      scroller.clientHeight * 0.6;
    scroller.scrollTo({
      top: Math.max(0, top),
      behavior: smooth && !prefersReducedMotion() ? "smooth" : "auto",
    });
    return true;
  };

  /**
   * The fit moment. The page is measured at each step from as designed until it fits; the
   * readout counts down through those real numbers, then the preview shows the fitted page and
   * the cut line turns into a green seam. Reduced motion skips the count.
   */
  const fitNow = async () => {
    const target = tailoring.pageTarget;
    if (target === null) return;
    const run = ++momentRun;
    clearTimeout(momentTimer);
    clearTimeout(previewTimer);
    previewRun++;
    setFitting(true);
    setSeam(false);
    showCut(true);
    let next: TailorPreview | null = null;
    try {
      next = await previewTailored(id, draftOf(snapshot(tailoring)), true);
    } catch {
      next = null;
    }
    if (run !== momentRun) return;
    if (!next) {
      setFitting(false);
      setCounting(null);
      toast("Couldn’t fit the page. Try again.", { tone: "error" });
      return;
    }
    const numbers = countdown(next.trail ?? []);
    if (!prefersReducedMotion() && numbers.length > 1) {
      setCounting(numbers[0] as number);
      const each = Math.round(COUNT_MS / (numbers.length - 1));
      for (const number of numbers.slice(1)) {
        await wait(each);
        if (run !== momentRun) return;
        setCounting(number);
      }
    }
    const before = document.querySelector(".preview__page canvas");
    setPrinted(next);
    setCounting(null);
    setFitting(false);
    if (!next.page.fits) return;
    setSeam(true);
    settleWhenDrawn(run, before);
    toast(fitsText(target), {
      action: { label: "Undo", run: () => setTighten(false) },
    });
  };

  /** Once the fitted pages are drawn, brings the seam into view and settles the page. */
  const settleWhenDrawn = (run: number, before: Element | null, tries = 0) => {
    if (run !== momentRun || tries > 180) return;
    const seamMark = document.querySelector<HTMLElement>(".tailor-cut--fits");
    // Wait for the fitted pages: the old ones go when the new print is drawn.
    const redrawn = document.querySelector(".preview__page canvas") !== before;
    if (!seamMark || !redrawn) {
      requestAnimationFrame(() => settleWhenDrawn(run, before, tries + 1));
      return;
    }
    // The preview brings the section into view a frame after it draws; the seam comes after.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (run === momentRun) showCut(true);
      })
    );
    const page = seamMark.closest(".preview__page");
    if (page) {
      void play(page, [{ scale: "1.012" }, { scale: "1" }], {
        duration: "settle",
        easing: "spring",
      });
    }
  };

  const setTighten = (on: boolean) => {
    update((draft) => {
      draft.autoFit = on;
    });
    save("fit:tighten", { kind: "app", edit: { type: "fit", autoFit: on } });
    if (on) void fitNow();
    else {
      momentRun++;
      setFitting(false);
      setCounting(null);
      edited();
    }
  };

  const setTarget = (pages: number) => {
    update((draft) => {
      draft.pageTarget = pages;
    });
    save("fit:target", { kind: "app", edit: { type: "fit", pageTarget: pages } });
    if (tailoring.autoFit) void fitNow();
    else edited();
  };

  const page = () => printed()?.page;
  const shownReadout = () => {
    const count = counting();
    const target = tailoring.pageTarget;
    if (count !== null && target !== null) {
      return count > 0
        ? { tone: "over" as const, text: overText(count, target) }
        : { tone: "fits" as const, text: fitsText(target) };
    }
    const result = page();
    return result ? readout(result) : null;
  };
  const canFit = () => {
    const result = page();
    return Boolean(result && !result.fits && !tailoring.autoFit && tailoring.pageTarget);
  };

  // ── Download ─────────────────────────────────────────────────────────────────────────────
  const download = async () => {
    flushJob();
    await queue.flush();
    if (queue.pending()) {
      const reason = queue.refused();
      if (reason) toast(reason, { tone: "error" });
      return;
    }
    const go = async () => {
      try {
        window.location.assign(await getDownloadUrl(id, "pdf"));
      } catch {
        toast("Couldn’t start the download. Try again.", { tone: "error" });
      }
    };
    const result = page();
    if (result && !result.fits && result.pageTarget) {
      toast(`It runs ${overText(result.linesOver, result.pageTarget)}. Download anyway?`, {
        action: { label: "Download", run: () => void go() },
      });
      return;
    }
    await go();
  };

  // ── Keeping up ───────────────────────────────────────────────────────────────────────────
  // What was changed elsewhere. It comes only while nothing here is unsaved. A detail that can't
  // be saved as it is typed stays.
  createEffect(
    () => props.state,
    (state) => {
      const before = { profile: snapshot(profile), draft: draftOf(snapshot(tailoring)) };
      const unsent = Object.keys(jobErrors()) as JobField[];
      const kept = unsent.map((field) => [field, tailoring[field]]);
      const next: Tailoring = { ...fromState(state), ...Object.fromEntries(kept) };
      // What is there instead of a detail that stays, the person hasn't seen.
      const known = unsent.map((field) => [field, seenOf({ kind: "details", field, text: "" })[0]]);
      loaded = state;
      texts.clear();
      for (const [field, text] of known) texts.settle(field as JobField, text as string);
      if (state === first) return;
      setProfile(() => structuredClone(state.profile));
      setTailoring(() => next);
      flush();
      if (!sameJson(before, { profile: state.profile, draft: draftOf(next) })) {
        setSeam(false);
        void printNow();
      }
    }
  );
  // A preview that failed because the server stopped prints once it is back.
  createEffect(stopped, (start, before) => {
    if (before && !start) void printNow();
  });

  onSettled(() => {
    void printNow();
    const done = keepUnsaved({
      pending: () => typing !== null || jobTimers.size > 0 || queue.pending(),
      save: () => {
        if (typing) actions.commitWording(typing.itemId, typing.field, false);
        flushJob();
        conflict.open();
        return queue.retry();
      },
      refused: queue.refused,
    });
    return () => {
      done();
      clearTimeout(previewTimer);
      clearTimeout(momentTimer);
      previewRun++;
      momentRun++;
    };
  });

  const target = () => ({ section: current() === "job" ? "basics" : current(), item: open() });
  const peek = () => (
    <JobPeek text={tailoring.jobDescription} open={jobOpen()} onToggle={setJobOpen} />
  );

  return (
    <>
      <SectionEditor
        class="tailor"
        label="Application sections"
        head={
          <a class="tailor-back" href={`/applications/${id}`}>
            <Icon name="chevron-left" class="tailor-back__icon" />
            <div class="tailor-back__text">
              <h1 class="tailor-back__company">{tailoring.company || "No company"}</h1>
              <span class="tailor-back__role">{tailoring.role}</span>
            </div>
          </a>
        }
        foot={
          <Button class="tailor-download" onClick={() => void download()} aria-label="Download PDF">
            <Icon name="download" />
            <span class="tailor-download__label">Download PDF</span>
          </Button>
        }
        sections={sections()}
        current={current()}
        onSelect={select}
        previewButton={previewButtonText(page())}
        preview={
          <ResumePreview
            preview={printed() === undefined ? undefined : (printed() as TailorPreview).preview}
            label="This application’s resume as it prints"
            target={target()}
            emptyText="Nothing to print yet. Keep something, or fill in your profile."
            bar={
              <div class="fit-bar">
                <span class="fit-bar__label" aria-hidden="true">
                  Pages
                </span>
                <Segmented
                  label="Pages"
                  class="fit-bar__pages"
                  options={PAGE_OPTIONS}
                  value={tailoring.pageTarget === null ? "" : String(tailoring.pageTarget)}
                  onChange={(value) => setTarget(Number(value))}
                />
                <Switch
                  class="fit-bar__tighten"
                  label="Tighten"
                  checked={tailoring.autoFit}
                  onChange={(event) => setTighten(event.currentTarget.checked)}
                />
                <span
                  class={["fit-readout", `fit-readout--${shownReadout()?.tone ?? "none"}`]}
                  role="status"
                  // The countdown changes the text every few frames: announce only where it lands.
                  aria-live={counting() !== null || fitting() ? "off" : "polite"}
                  aria-busy={fitting() ? "true" : "false"}
                >
                  <span class="fit-readout__page" aria-hidden="true" />
                  <span class="fit-readout__text">{shownReadout()?.text ?? ""}</span>
                  <Show
                    when={
                      !fitting() &&
                      page() &&
                      readout(page() as NonNullable<ReturnType<typeof page>>).hint
                    }
                  >
                    {(hint) => <span class="fit-readout__hint"> {hint()}</span>}
                  </Show>
                </span>
                <Show when={canFit()}>
                  <Button
                    size="small"
                    variant="primary"
                    class="fit-bar__fit"
                    onClick={(event) => {
                      // The button goes once it fits; focus moves to the switch it turned on.
                      const bar = event.currentTarget.closest(".fit-bar");
                      setTighten(true);
                      queueMicrotask(() =>
                        bar?.querySelector<HTMLElement>(".fit-bar__tighten input")?.focus()
                      );
                    }}
                  >
                    Fit to {tailoring.pageTarget} {tailoring.pageTarget === 1 ? "page" : "pages"}
                  </Button>
                </Show>
              </div>
            }
            pageOverlay={(number, drawn) => (
              <CutMark
                page={number}
                printed={drawn}
                target={tailoring.pageTarget}
                over={Boolean(page() && !(page() as NonNullable<ReturnType<typeof page>>).fits)}
                fits={seam()}
                text={shownReadout()?.text ?? ""}
              />
            )}
          />
        }
      >
        <Show when={current() === "job"}>
          <JobPane tailoring={tailoring} errors={jobErrors()} onChange={changeJob} />
        </Show>
        <Show when={current() === "basics"}>
          <TailorBasicsPane profile={profile} tailoring={tailoring} actions={actions} />
        </Show>
        <Show when={current() === "summary"}>
          <TailorSummaryPane
            profile={profile}
            tailoring={tailoring}
            actions={actions}
            moves={moves("summary", "Summary")}
            sub={subOf("summary")}
            peek={peek()}
          />
        </Show>
        <Show when={sectionSpec(current())} keyed>
          {(spec) => (
            <TailorListPane
              spec={spec}
              profile={profile}
              tailoring={tailoring}
              actions={actions}
              moves={moves(spec.key, spec.title)}
              sub={subOf(spec.key)}
              peek={peek()}
              open={open()}
              onOpen={setOpen}
            />
          )}
        </Show>
      </SectionEditor>
      <ConflictDialog conflict={conflict} onSettle={settle} />
    </>
  );
}

/**
 * Where the page target ends, drawn on the preview: a dashed cut line with the overflow hatched
 * below it while the resume runs over, and a green seam once a fit lands. The line sits at the
 * bottom margin of the last page the target allows.
 */
function CutMark(props: {
  page: number;
  printed: PrintedPreview;
  target: number | null;
  over: boolean;
  fits: boolean;
  text: string;
}) {
  const at = () => {
    const [, height] = props.printed.pageSize;
    const bottom = props.printed.margins[3];
    return `${((height - bottom) / height) * 100}%`;
  };
  const state = () => (props.fits ? "fits" : props.over ? "over" : null);
  return (
    <>
      <Show when={props.target !== null && props.page === props.target && state()}>
        <div
          class={["tailor-cut", `tailor-cut--${state()}`]}
          style={{ top: at() }}
          aria-hidden="true"
        >
          <span class="tailor-cut__label">
            <Show when={props.fits} fallback={<Icon name="scissors" />}>
              <Icon name="check" />
            </Show>
            {props.text}
          </span>
        </div>
      </Show>
      <Show when={props.target !== null && props.over && props.page > (props.target ?? 0)}>
        <div class="tailor-offcut" aria-hidden="true" />
      </Show>
    </>
  );
}
