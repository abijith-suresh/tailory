import { Title } from "@solidjs/meta";
import { useNavigate, useParams } from "@solidjs/router";
import { isServer } from "@solidjs/web";
import { createEffect, createMemo, createSignal, Loading, Show } from "solid-js";

import { JobDetails, type StatusMove } from "../components/application/JobDetails";
import { MarkLayer, type PlacedMark } from "../components/application/MarkLayer";
import { ResumeSheets } from "../components/application/ResumeSheets";
import { SentNote } from "../components/application/SentNote";
import { Button, LinkButton } from "../components/Button";
import { Dialog } from "../components/Dialog";
import { EmptyState } from "../components/EmptyState";
import { Icon } from "../components/Icon";
import { Menu, type MenuEntry } from "../components/Menu";
import { Missing } from "../components/Missing";
import { ChangePopover, type LineEdit } from "../components/review/ChangePopover";
import { createReview, type Run } from "../components/review/create-review";
import { ReviewBar } from "../components/review/ReviewBar";
import { ApplicationSkeleton } from "../components/Skeleton";
import {
  BOARD_STATUS_LABELS,
  OfferTag,
  OUTCOME_LABELS,
  OUTCOMES,
  OutcomeTag,
  StatusTag,
} from "../components/StatusTag";
import { fitsText, overText } from "../components/tailor/fit";
import { inPlace } from "../lib/focus";
import { check, live, wrote } from "../lib/live";
import { indexRuns, placeSpot, textLeft } from "../lib/pdf-marks";
import { type DrawnPage, drawPdf } from "../lib/pdf-pages";
import { toast, UNREACHABLE } from "../lib/toast";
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
  const name = () => [app().company, app().role].filter(Boolean).join(", ");

  // ── The pages ──────────────────────────────────────────────────────────────────────────────
  const [pages, setPages] = createSignal<DrawnPage[]>([]);
  const [drawError, setDrawError] = createSignal(false);
  /** The PDF the pages show, or the one that couldn't be drawn. */
  const [drawnPdf, setDrawnPdf] = createSignal<string | null>(null);
  // Drawn in the browser only. The effect is made on the server too, so both sides make the
  // same computations and hydration lines up; only its body is skipped there.
  let drawing = 0;
  const draw = async (pdf: string, current: number) => {
    try {
      const drawn = await drawPdf(pdf);
      if (current !== drawing) return;
      inPlace(() => {
        setDrawError(false);
        setPages(drawn);
        setDrawnPdf(pdf);
      });
    } catch {
      if (current !== drawing) return;
      inPlace(() => {
        setDrawError(true);
        setDrawnPdf(pdf);
      });
    }
  };
  createEffect(
    () => props.view.pdf,
    (pdf) => {
      if (isServer) return;
      const current = ++drawing;
      if (pdf) void draw(pdf, current);
      else {
        setPages([]);
        setDrawnPdf(null);
      }
    }
  );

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
  const [marksHidden, setMarksHidden] = createSignal(false);
  const review = createReview<PlacedItem>({
    target: () => ({ kind: "application", id: id() }),
    items: () => props.view.review,
    busy,
    run,
    home: () => document.getElementById("application-title"),
  });

  const index = createMemo(() => indexRuns(pages().flatMap((page) => page.runs)));
  const left = createMemo(() => textLeft(pages().flatMap((page) => page.runs)));
  // Each change is a mark where it shows on the pages, or a chip under the bar.
  const placed = createMemo(() => {
    const marks: PlacedMark[] = [];
    const chips: PlacedItem[] = [];
    for (const item of review.items()) {
      const place = marksHidden() ? null : item.spot && placeSpot(index(), item.spot);
      if (place) marks.push({ item, place });
      // While the pages are still being drawn, where a change goes isn't known.
      else if (!item.spot || marksHidden() || drawnPdf() === props.view.pdf) chips.push(item);
    }
    return { marks, chips };
  });

  // The marks are drawn anew when one settles and when the view reloads: focus that was on one
  // (or in its popover) finds its way back.
  createEffect(
    () => (review.open() ? null : placed()),
    (shown) => {
      if (shown) review.focus.restore();
    }
  );

  const editWording = async (line: LineEdit) =>
    (await run(() => changeApplication(id(), { type: "reword", ...line }))) !== null;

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
    const done = await run(() => changeApplication(id(), { type: "status", ...next }));
    if (done === null || !statusMoves) return;
    toast(`Moved to ${statusWords(next.status, next.outcome ?? null)}`, {
      action: undoOf(done.changeId),
    });
  };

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
  const reviewing = () => review.items().length > 0;

  return (
    <>
      <Title>{`${app().company || "Application"} · Tailory`}</Title>
      <a class="back-link" href="/">
        <Icon name="chevron-down" class="back-link__icon" />
        Applications
      </a>
      <div class="app-head">
        <div class="app-head__name">
          <h1 class="page-title" id="application-title" tabindex="-1">
            {app().company || "No company"}
          </h1>
          <p class="app-head__role">{app().role}</p>
        </div>
        <div class="app-head__actions">
          <Menu
            items={statusItems()}
            triggerClass="button button--secondary status-pill"
            triggerLabel={`Status: ${statusWords(app().status, app().outcome)}${app().offer ? ", offer" : ""}`}
            trigger={
              <>
                <StatusTag status={app().status} />
                <Show when={app().status === "closed" && app().outcome}>
                  {(outcome) => <OutcomeTag outcome={outcome()} />}
                </Show>
                <Show when={app().offer}>
                  <OfferTag />
                </Show>
                <Icon name="chevron-down" class="status-pill__chevron" />
              </>
            }
          />
          <Show when={!sent()}>
            <LinkButton href={tailorHref()}>
              <Icon name="scissors" class="app-head__icon" />
              Tailor
            </LinkButton>
          </Show>
          <Button
            // The one main button is in the bar while there is a bar.
            variant={reviewing() || over() ? "secondary" : "primary"}
            disabled={!props.view.pdf}
            onClick={() => void download("pdf")}
          >
            <Icon name="download" class="app-head__icon" />
            Download PDF
          </Button>
          <Menu
            align="end"
            triggerLabel="More actions"
            triggerClass="button button--secondary button--icon app-head__more"
            trigger={<Icon name="more" />}
            items={[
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
              { label: "Delete application", danger: true, onSelect: () => setConfirmDelete(true) },
            ]}
          />
        </div>
      </div>

      <div class="app-grid">
        <section
          class="stage"
          aria-label={sent() ? "Resume as it was sent" : "Resume as it prints"}
        >
          <Show when={sent()}>
            <SentNote at={app().appliedAt} />
          </Show>
          <div class="stage__bars">
            <Show when={!reviewing() && over()}>
              {(words) => (
                <div class="stage-bar stage-bar--over">
                  <p class="stage-bar__text">
                    <b>{words()}.</b>
                    <Show when={!canTighten()}> Tightening won’t fit it.</Show>
                  </p>
                  <Show
                    when={canTighten()}
                    fallback={
                      <LinkButton size="small" variant="primary" href={tailorHref()}>
                        Choose what to leave out
                      </LinkButton>
                    }
                  >
                    <Button
                      size="small"
                      variant="primary"
                      disabled={busy()}
                      onClick={() => void tighten()}
                    >
                      Tighten to fit
                    </Button>
                  </Show>
                </div>
              )}
            </Show>
            <ReviewBar review={review} chips={placed().chips}>
              <Show when={over()}>
                {(words) => (
                  <>
                    {" · "}
                    <span class="stage-bar__over">{words()}</span>
                  </>
                )}
              </Show>
            </ReviewBar>
          </div>

          <Show
            when={props.view.pdf}
            fallback={
              <EmptyState
                title={sent() ? "Nothing to print" : "Nothing to print yet"}
                level={2}
                actions={
                  props.view.allLeftOut || sent() ? undefined : (
                    <LinkButton href="/profile">Go to your profile</LinkButton>
                  )
                }
              >
                <p>{props.view.printError}</p>
              </EmptyState>
            }
          >
            <ResumeSheets
              pages={pages()}
              label={`Resume for ${name()}, as it ${sent() ? "was sent" : "will print"}`}
              pageTarget={sent() ? null : (props.view.page?.pageTarget ?? null)}
              fits={props.view.page?.fits ?? true}
              placeholder={
                drawError()
                  ? "The pages couldn’t be drawn. Download the PDF to see them."
                  : undefined
              }
              overlay={(_page, pageIndex) => (
                <MarkLayer
                  page={pageIndex}
                  marks={placed().marks}
                  textLeft={left()}
                  review={review}
                />
              )}
            />
          </Show>
        </section>

        <JobDetails
          application={app()}
          page={props.view.page}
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
        />
      </div>

      <ChangePopover review={review} onEdit={editWording} />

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
