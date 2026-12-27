import { Title } from "@solidjs/meta";
import { useNavigate, useParams } from "@solidjs/router";
import { isServer } from "@solidjs/web";
import { createEffect, createMemo, createSignal, Loading, Show } from "solid-js";

import { JobDetails, type StatusMove } from "../components/application/JobDetails";
import { MarkLayer, type PlacedMark } from "../components/application/MarkLayer";
import { ResumeSheets } from "../components/application/ResumeSheets";
import { Button, LinkButton } from "../components/Button";
import { Dialog } from "../components/Dialog";
import { EmptyState } from "../components/EmptyState";
import { Icon } from "../components/Icon";
import { Menu, type MenuEntry } from "../components/Menu";
import { ChangePopover } from "../components/review/ChangePopover";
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
import { inPlace } from "../lib/focus";
import { check, live } from "../lib/live";
import { indexRuns, placeSpot, textLeft } from "../lib/pdf-marks";
import { type DrawnPage, drawPdf } from "../lib/pdf-pages";
import { toast, UNREACHABLE } from "../lib/toast";
import { deleteApplicationById, getApplicationPageView } from "../server/application-functions";
import type { ApplicationPage, PlacedItem } from "../server/application-page";
import { changeApplication, getDownloadUrl } from "../server/functions";
import type { ReviewItem } from "../server/review";
import { undoLoggedChange } from "../server/review-functions";

export default function Application() {
  const params = useParams<{ id: string }>();
  const [screen, reload] = live(() => params.id, getApplicationPageView);

  return (
    <Loading fallback={<ApplicationSkeleton />}>
      <Show
        when={screen()}
        fallback={
          <>
            <Title>Not found · Tailory</Title>
            <div class="page-head">
              <h1 class="page-title">Application not found</h1>
            </div>
            <EmptyState
              title="This application isn’t here"
              actions={
                <LinkButton variant="primary" href="/">
                  Go to applications
                </LinkButton>
              }
            >
              <p>It may have been deleted.</p>
            </EmptyState>
          </>
        }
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

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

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

  const editWording = async (wording: NonNullable<ReviewItem["wording"]>, text: string) =>
    (await run(() => changeApplication(id(), { type: "reword", ...wording, text }))) !== null;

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
    if (done === null) return;
    const page = props.view.page;
    const said = page?.fits
      ? `Fits on ${plural(page.pageTarget ?? 1, "page")}`
      : `Still ${plural(page?.linesOver ?? 0, "line")} over at the tightest`;
    toast(said, { action: undoOf(done.changeId) });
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
    const go = async () => {
      try {
        window.location.assign(await getDownloadUrl(id(), format));
      } catch {
        toast("Couldn’t start the download. Try again.", { tone: "error" });
      }
    };
    const page = props.view.page;
    if (format === "pdf" && page && !page.fits && page.pageTarget !== null) {
      toast(`This prints ${plural(page.linesOver, "line")} onto page ${page.pageTarget + 1}.`, {
        action: { label: "Download anyway", run: () => void go() },
      });
      return;
    }
    await go();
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
    ...(app().status !== "interviewing"
      ? []
      : ([
          { kind: "separator" },
          {
            kind: "checkbox",
            label: "Offer",
            checked: app().offer,
            onChange: (offer: boolean) => void move({ status: app().status, offer }),
          },
        ] as MenuEntry[])),
  ];

  const tailorHref = () => `/applications/${id()}/tailor`;
  // Tightening is offered only when it would fit; past that, only leaving things out helps.
  const canTighten = () => !app().autoFit && props.view.tightenFits === true;
  const over = () => (props.view.page && !props.view.page.fits ? props.view.page : null);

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
          <LinkButton href={tailorHref()} class="app-head__tailor" aria-label="Tailor">
            <Icon name="scissors" class="app-head__icon" />
            <span class="app-head__tailor-label">Tailor</span>
          </LinkButton>
          <Button
            variant="primary"
            class="app-head__download"
            disabled={!props.view.pdf}
            onClick={() => void download("pdf")}
          >
            <Icon name="download" class="app-head__icon" />
            Download PDF
          </Button>
          <Menu
            align="end"
            triggerLabel="More actions"
            triggerClass="button button--secondary button--icon"
            trigger={<Icon name="more" />}
            items={[
              { label: "Download JSON", onSelect: () => void download("json") },
              { label: app().archived ? "Unarchive" : "Archive", onSelect: () => void archive() },
              { kind: "separator" },
              { label: "Delete application", danger: true, onSelect: () => setConfirmDelete(true) },
            ]}
          />
        </div>
      </div>

      <div class="app-grid">
        <section class="stage" aria-label="Resume as it prints">
          <div class="stage__bars">
            <Show when={over()}>
              {(page) => (
                <div class="stage-bar stage-bar--over">
                  <span class="stage-bar__text">
                    <span class="stage-bar__swatch stage-bar__swatch--over" aria-hidden="true" />
                    <span>
                      <b>{`${plural(page().linesOver, "line")} over ${plural(page().pageTarget ?? 0, "page")}.`}</b>{" "}
                      {canTighten()
                        ? "Tighter spacing would fit it."
                        : "Even the tightest spacing won’t fit it."}
                    </span>
                  </span>
                  <Show when={canTighten()}>
                    <Button
                      size="small"
                      variant="primary"
                      disabled={busy()}
                      onClick={() => void tighten()}
                    >
                      Tighten to fit
                    </Button>
                  </Show>
                  <LinkButton
                    size="small"
                    variant={canTighten() ? "secondary" : "primary"}
                    href={tailorHref()}
                  >
                    Choose what to leave out
                  </LinkButton>
                </div>
              )}
            </Show>
            <ReviewBar review={review} chips={placed().chips}>
              <Show when={review.items().some((item) => item.spot)}>
                <Button
                  size="small"
                  variant="quiet"
                  aria-pressed={marksHidden() ? "true" : "false"}
                  onClick={() => {
                    review.close();
                    setMarksHidden(!marksHidden());
                  }}
                >
                  {marksHidden() ? "Show marks" : "Hide marks"}
                </Button>
              </Show>
            </ReviewBar>
          </div>

          <Show
            when={props.view.pdf}
            fallback={
              <EmptyState
                title="Nothing to print yet"
                level={2}
                actions={<LinkButton href="/profile">Go to your profile</LinkButton>}
              >
                <p>
                  {props.view.profileEmpty
                    ? "Your profile is empty. Add your career history, or ask your agent to, and it shows here."
                    : (props.view.printError ?? "This application leaves everything out.")}
                </p>
              </EmptyState>
            }
          >
            <ResumeSheets
              pages={pages()}
              label={`Resume for ${name()}, as it will print`}
              pageTarget={props.view.page?.pageTarget ?? null}
              fits={props.view.page?.fits ?? true}
              linesOver={props.view.page?.linesOver ?? 0}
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
          saveNotes={async (notes) => {
            try {
              const result = await changeApplication(id(), { type: "details", notes });
              // Writing notes can answer an agent's, or take on an application one added.
              void check();
              return result.ok;
            } catch {
              return false;
            }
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
        <p>Its tailored resume, notes and dates go. Your profile stays as it is.</p>
      </Dialog>
    </>
  );
}
