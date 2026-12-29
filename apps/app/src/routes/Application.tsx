import { Title } from "@solidjs/meta";
import { useBeforeLeave, useNavigate, useParams } from "@solidjs/router";
import {
  createEffect,
  createMemo,
  createSignal,
  flush,
  Loading,
  onSettled,
  Show,
  untrack,
} from "solid-js";

import { EditDetails } from "../components/application/EditDetails";
import { EditNextStep, type StepTask, stepSaid } from "../components/application/EditNextStep";
import { JobDetails, type StatusMove } from "../components/application/JobDetails";
import { SentNote } from "../components/application/SentNote";
import { Bar } from "../components/Bar";
import { Button, LinkButton } from "../components/Button";
import { Dialog } from "../components/Dialog";
import { EmptyState } from "../components/EmptyState";
import { Icon } from "../components/Icon";
import { Menu, type MenuEntry } from "../components/Menu";
import { Missing } from "../components/Missing";
import { createDrawing } from "../components/resume/drawing";
import { MarkLayer } from "../components/resume/MarkLayer";
import { type Cut, Resume } from "../components/resume/Resume";
import { ChangePopover, type LineEdit } from "../components/review/ChangePopover";
import { createReview, type Run } from "../components/review/create-review";
import { ReviewBar } from "../components/review/ReviewBar";
import { ApplicationSkeleton } from "../components/Skeleton";
import {
  ArchivedTag,
  BOARD_STATUS_LABELS,
  OfferTag,
  OUTCOME_LABELS,
  OUTCOMES,
  OutcomeTag,
  StatusTag,
} from "../components/StatusTag";
import { fitsText, overText } from "../components/tailor/fit";
import { today } from "../lib/applications";
import { isSecondClick } from "../lib/focus";
import { check, live, wrote } from "../lib/live";
import { mainAction } from "../lib/main-action";
import { arrive, prefersReducedMotion } from "../lib/motion";
import { indexRuns, placeSpot, textLeft } from "../lib/pdf-marks";
import { asksReview, keepPlace, placeFor } from "../lib/place";
import { toast, UNREACHABLE } from "../lib/toast";
import { createToday } from "../lib/today";
import { deleteApplicationById, getApplicationPageView } from "../server/application-functions";
import type { ApplicationPage, PlacedItem } from "../server/application-page";
import { changeApplication, getDownloadUrl } from "../server/functions";
import { undoLoggedChange } from "../server/review-functions";

export default function Application() {
  const params = useParams<{ id: string }>();
  const [screen, reload] = live(() => params.id, getApplicationPageView);

  return (
    <Loading fallback={<ApplicationSkeleton />}>
      <Show
        when={screen()}
        fallback={<Missing title="Application not found" reason="It may have been deleted." />}
      >
        {(view) => (
          // A new id is a new screen: nothing from the last application carries over.
          <Show when={view().application.id} keyed>
            <ApplicationScreen view={view()} reload={reload} />
          </Show>
        )}
      </Show>
    </Loading>
  );
}

function ApplicationScreen(props: { view: ApplicationPage; reload: () => Promise<unknown> }) {
  const navigate = useNavigate();
  const app = () => props.view.application;
  const id = () => app().id;
  /** The person came from Tailor to review, which starts where the first change is. */
  const reviews = untrack(() => asksReview(id()));
  const kept = reviews ? null : untrack(() => placeFor(id()));
  const day = createToday(() => props.view.today);
  const name = () => [app().company, app().role].filter(Boolean).join(", ");

  // ── The pages ──────────────────────────────────────────────────────────────────────────────
  const drawing = createDrawing(() => {
    const { pdf } = props.view;
    return pdf === null ? null : { pdf };
  });
  /** The pages on screen are the ones the marks are about, or there will be none. */
  const drawn = () => drawing.failed() || (drawing.of()?.pdf ?? null) === props.view.pdf;
  const runs = createMemo(() => drawing.pages().flatMap((page) => page.runs));

  const [busy, setBusy] = createSignal(false);

  /** Runs a write, then reloads or moves on. Speaks only when it fails. */
  const run: Run = async (work, next) => {
    setBusy(true);
    try {
      const result = await work();
      if (!result.ok) toast(result.error, { tone: "error" });
      const path = result.ok ? next?.(result.value) : null;
      if (path) navigate(path);
      else await props.reload();
      return result.ok ? result.value : null;
    } catch {
      toast(UNREACHABLE, { tone: "error" });
      return null;
    } finally {
      setBusy(false);
    }
  };

  // ── What agents changed ────────────────────────────────────────────────────────────────────
  const index = createMemo(() => indexRuns(runs()));
  const left = createMemo(() => textLeft(runs()));
  const review = createReview<PlacedItem>({
    target: () => ({ kind: "application", id: id() }),
    items: () => props.view.review,
    placeOf: ({ spot }) =>
      spot ? (placeSpot(index(), spot) ?? (drawn() ? null : undefined)) : null,
    busy,
    drawn,
    run,
    home: () => document.getElementById("application-title"),
  });
  onSettled(() => {
    if (reviews) review.start();
  });
  const [marksHidden, setMarksHidden] = createSignal(kept?.marksHidden ?? false);
  /** Hidden to read the page. A change that is open shows where it is all the same. */
  const showMarks = () => !marksHidden() || review.open() !== null;

  const editWording = async (line: LineEdit) =>
    (await run(() => changeApplication(id(), { type: "reword", ...line }))) !== null;

  // ── Coming back ────────────────────────────────────────────────────────────────────────────
  let stage: HTMLElement | undefined;
  let job: HTMLElement | undefined;
  const [jobOpen, setJobOpen] = createSignal(kept?.jobOpen ?? false);
  /** The room the resume had, until it is drawn again: a shorter page can't scroll as far. */
  const [room, setRoom] = createSignal(kept ? `${kept.resume}px` : undefined);
  useBeforeLeave(() =>
    keepPlace(id(), {
      page: window.scrollY,
      job: job?.scrollTop ?? 0,
      resume: stage?.offsetHeight ?? 0,
      jobOpen: jobOpen(),
      marksHidden: marksHidden(),
    })
  );
  /** The person went on by themselves meanwhile. */
  let tookOver = false;
  const putBack = () => {
    if (!kept || tookOver) return;
    window.scrollTo({ top: kept.page, behavior: "instant" });
    if (job) job.scrollTop = kept.job;
  };
  onSettled(() => {
    if (!kept) return;
    const moves = ["wheel", "touchstart", "pointerdown", "keydown"];
    const onMove = () => {
      tookOver = true;
    };
    for (const kind of moves) window.addEventListener(kind, onMove, { passive: true });
    // After the router, which scrolls once itself.
    const frame = requestAnimationFrame(putBack);
    return () => {
      cancelAnimationFrame(frame);
      for (const kind of moves) window.removeEventListener(kind, onMove);
    };
  });
  createEffect(drawn, (ready) => {
    if (!ready || !kept) return;
    requestAnimationFrame(() => {
      setRoom(undefined);
      flush();
      putBack();
      tookOver = true;
    });
  });

  // ── Status, fit, archive, delete, download ─────────────────────────────────────────────────
  const statusWords = (status: string, outcome: string | null) =>
    status === "closed" && outcome
      ? `Closed, ${OUTCOME_LABELS[outcome as keyof typeof OUTCOME_LABELS].toLowerCase()}`
      : BOARD_STATUS_LABELS[status as keyof typeof BOARD_STATUS_LABELS];

  const undoOf = (changeId: string | null) =>
    changeId ? { label: "Undo", run: () => void run(() => undoLoggedChange(changeId)) } : undefined;

  const move = async (next: StatusMove) => {
    const before = { status: app().status, outcome: app().outcome };
    const statusMoves =
      next.status !== before.status || (next.outcome ?? before.outcome) !== before.outcome;
    const wasSent = sent();
    const done = await run(() =>
      changeApplication(id(), { type: "status", ...next, today: today() })
    );
    if (!wasSent && sent()) requestAnimationFrame(showSent);
    if (done === null || !statusMoves) return;
    toast(`Moved to ${statusWords(next.status, next.outcome ?? null)}`, {
      action: undoOf(done.changeId),
    });
  };

  /** What a sent resume says comes in over the page, out of view of who had scrolled down. */
  const showSent = () =>
    document.querySelector(".sent-note")?.scrollIntoView({
      block: "nearest",
      behavior: prefersReducedMotion() ? "instant" : "smooth",
    });

  const setFit = (change: { pageTarget?: number | null; autoFit?: boolean }) =>
    run(() => changeApplication(id(), { type: "fit", ...change }));

  const tighten = async () => {
    const done = await setFit({ autoFit: true });
    const page = props.view.page;
    if (done === null || !page?.fits || page.pageTarget === null) return;
    toast(fitsText(page.pageTarget), { action: undoOf(done.changeId) });
  };

  const archive = async () => {
    const archived = !app().archived;
    const done = await run(() => changeApplication(id(), { type: "archive", archived }));
    if (done === null) return;
    toast(archived ? "Archived. It’s hidden from the board." : "Back on the board", {
      action: undoOf(done.changeId),
    });
  };

  const [editing, setEditing] = createSignal(false);
  const [stepTask, setStepTask] = createSignal<StepTask | null>(null);

  const [confirmDelete, setConfirmDelete] = createSignal(false);
  const remove = async () => {
    setBusy(true);
    try {
      const result = await deleteApplicationById(id());
      if (!result.ok) {
        toast(result.error, { tone: "error" });
        return;
      }
      setConfirmDelete(false);
      navigate("/");
    } catch {
      toast(UNREACHABLE, { tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  const download = async (format: "pdf" | "json") => {
    try {
      window.location.assign(await getDownloadUrl(id(), format));
    } catch {
      toast("Couldn’t start the download. Try again.", { tone: "error" });
    }
  };

  const statusItems = (): MenuEntry[] => [
    ...(["drafting", "applied", "interviewing"] as const).map(
      (status): MenuEntry => ({
        kind: "checkbox",
        label: BOARD_STATUS_LABELS[status],
        checked: app().status === status,
        onChange: () => {
          if (app().status !== status) void move({ status });
        },
      })
    ),
    ...(app().status === "interviewing"
      ? [
          {
            kind: "checkbox",
            label: "Offer",
            checked: app().offer,
            onChange: (offer: boolean) => void move({ status: app().status, offer }),
          } as const,
        ]
      : []),
    { kind: "separator" },
    { kind: "label", label: "Closed" },
    ...OUTCOMES.map(
      (outcome): MenuEntry => ({
        kind: "checkbox",
        label: OUTCOME_LABELS[outcome],
        checked: app().status === "closed" && app().outcome === outcome,
        onChange: () => {
          if (app().status !== "closed" || app().outcome !== outcome)
            void move({ status: "closed", outcome });
        },
      })
    ),
  ];

  const tailorHref = () => `/applications/${id()}/tailor`;
  // Tightening is offered only when it would fit; past that, only leaving things out helps.
  const canTighten = () => !app().autoFit && props.view.tightenFits === true;
  const sent = () => app().sent !== null;
  /** Page length can't be fixed once it is sent. */
  const over = () => {
    const page = sent() ? null : props.view.page;
    return page && !page.fits ? overText(page.linesOver, page.pageTarget ?? 0) : null;
  };
  const cut = (): Cut | null => {
    const page = sent() ? null : props.view.page;
    if (!page || page.pageTarget === null) return null;
    return { after: page.pageTarget, state: page.fits ? "fits" : "over" };
  };
  const reviewing = () => review.items().length > 0;
  /** Which button is the main one. Every other on the page is secondary. */
  const mainButton = () =>
    mainAction({
      status: app().status,
      archived: app().archived,
      reviewing: reviewing(),
      prints: props.view.pdf !== null,
      allLeftOut: props.view.allLeftOut,
      tailored: props.view.tailored,
      over: over() !== null,
      canTighten: canTighten(),
    });

  return (
    <>
      <Title>{`${app().company || "Application"} · Tailory`}</Title>
      <div class="frame frame--aside">
        <div class="pane pane--desk">
          <Bar
            title={app().company || "No company"}
            detail={app().role}
            level={1}
            id="application-title"
            back={{ href: "/", label: "Applications" }}
            below={
              <>
                <Menu
                  items={statusItems()}
                  triggerClass="button button--secondary status-pill"
                  triggerLabel={`Status: ${statusWords(app().status, app().outcome)}${app().offer ? ", offer" : ""}${app().archived ? ", archived" : ""}`}
                  trigger={
                    <>
                      <StatusTag status={app().status} />
                      <Show when={app().status === "closed" && app().outcome}>
                        {(outcome) => <OutcomeTag outcome={outcome()} />}
                      </Show>
                      <Show when={app().offer}>
                        <OfferTag />
                      </Show>
                      <Show when={app().archived}>
                        <ArchivedTag />
                      </Show>
                      <Icon name="chevron-down" class="status-pill__chevron" />
                    </>
                  }
                />
                <Show when={!sent()}>
                  <LinkButton
                    variant={mainButton() === "tailor" ? "primary" : "secondary"}
                    href={tailorHref()}
                  >
                    <Icon name="scissors" />
                    Tailor
                  </LinkButton>
                </Show>
                <Button
                  variant={mainButton() === "download" ? "primary" : "secondary"}
                  disabled={!props.view.pdf}
                  onClick={() => void download("pdf")}
                >
                  <Icon name="download" />
                  Download PDF
                </Button>
              </>
            }
          >
            <Menu
              align="end"
              triggerLabel="More actions"
              triggerClass="button button--secondary button--icon"
              trigger={<Icon name="more" />}
              items={[
                { label: "Edit details", onSelect: () => setEditing(true) },
                ...(review.items().some((item) => item.spot)
                  ? [
                      {
                        label: marksHidden() ? "Show marks" : "Hide marks",
                        onSelect: () => setMarksHidden(!marksHidden()),
                      },
                    ]
                  : []),
                { label: "Download JSON", onSelect: () => void download("json") },
                { label: app().archived ? "Unarchive" : "Archive", onSelect: () => void archive() },
                { kind: "separator" },
                {
                  label: "Delete application",
                  danger: true,
                  onSelect: () => setConfirmDelete(true),
                },
              ]}
            />
          </Bar>
          <div ref={arrive} class="pane-body">
            <section
              ref={(element) => {
                stage = element;
              }}
              class="stage"
              style={{ "min-height": room() }}
              aria-label={sent() ? "Resume as it was sent" : "Resume as it prints"}
            >
              <Show when={sent()}>
                <SentNote at={app().appliedAt} />
              </Show>
              <div class="over-resume stage__bars">
                <Show when={!reviewing() && over()}>
                  {(words) => (
                    <div class="stage-bar stage-bar--over">
                      <div class="stage-bar__row">
                        <p class="stage-bar__text">
                          {/* One run of words: the bar would space two apart. */}
                          <span>
                            <b>{words()}.</b>
                            <Show when={!canTighten()}> Tightening won’t fit it.</Show>
                          </span>
                        </p>
                        <div class="stage-bar__answers">
                          <Show
                            when={canTighten()}
                            fallback={
                              <LinkButton
                                size="small"
                                variant={mainButton() === "leave out" ? "primary" : "secondary"}
                                href={tailorHref()}
                                // It came where Keep all was.
                                onClick={(event) => {
                                  if (isSecondClick(event)) event.preventDefault();
                                }}
                              >
                                Choose what to leave out
                              </LinkButton>
                            }
                          >
                            <Button
                              size="small"
                              variant={mainButton() === "tighten" ? "primary" : "secondary"}
                              disabled={busy()}
                              onClick={(event) => {
                                if (!isSecondClick(event)) void tighten();
                              }}
                            >
                              Tighten to fit
                            </Button>
                          </Show>
                        </div>
                      </div>
                    </div>
                  )}
                </Show>
                <ReviewBar review={review} />
              </div>

              <Show
                when={props.view.pdf}
                fallback={
                  <EmptyState
                    title={sent() ? "Nothing to print" : "Nothing to print yet"}
                    actions={
                      props.view.allLeftOut || sent() ? undefined : (
                        <LinkButton
                          variant={mainButton() === "go to profile" ? "primary" : "secondary"}
                          href="/profile"
                        >
                          Go to your profile
                        </LinkButton>
                      )
                    }
                  >
                    <p>{props.view.printError}</p>
                  </EmptyState>
                }
              >
                <Resume
                  drawing={drawing}
                  label={`Resume for ${name()}, as it ${sent() ? "was sent" : "will print"}`}
                  cut={cut()}
                  marks={(page) => (
                    <Show when={showMarks()}>
                      <MarkLayer page={page} textLeft={left()} review={review} />
                    </Show>
                  )}
                />
              </Show>
            </section>
          </div>
        </div>

        <aside
          ref={(element) => {
            job = element;
          }}
          class="pane pane--aside"
          aria-label="Job details"
        >
          <Bar title="Job" />
          <JobDetails
            application={app()}
            today={day()}
            onStep={setStepTask}
            page={props.view.page}
            saysOver={reviewing()}
            onFit={(change) => void setFit(change)}
            saveNotes={async (notes, seen) => {
              const edit = { type: "details", notes, seen: { notes: seen } };
              const result = await changeApplication(id(), edit);
              // Writing notes can answer an agent's, or take on an application one added.
              if (result.ok) {
                wrote();
                void check();
              }
              return result;
            }}
            open={jobOpen()}
            onOpen={setJobOpen}
          />
        </aside>
      </div>

      <ChangePopover review={review} onEdit={editWording} />

      <EditDetails
        open={editing()}
        details={app()}
        onClose={() => setEditing(false)}
        onSaved={({ changeId }) => {
          void props.reload();
          toast("Details saved", { action: undoOf(changeId) });
        }}
      />

      <EditNextStep
        task={stepTask()}
        application={app()}
        onClose={() => setStepTask(null)}
        onSaved={({ changeId, nextStep }) => {
          const had = app().nextStep !== null;
          void props.reload();
          toast(stepSaid(had, nextStep !== null), { action: undoOf(changeId) });
        }}
        onError={(message) => toast(message, { tone: "error" })}
      />

      <Dialog
        open={confirmDelete()}
        onClose={() => setConfirmDelete(false)}
        title={`Delete ${app().company || "this application"}?`}
        size="small"
        dismissable
        footer={
          <>
            <Button onClick={() => setConfirmDelete(false)}>Cancel</Button>
            <Button variant="danger-solid" busy={busy()} onClick={() => void remove()}>
              Delete
            </Button>
          </>
        }
      >
        <p>This deletes its resume, notes and dates. You can’t undo it. Your profile stays.</p>
      </Dialog>
    </>
  );
}
