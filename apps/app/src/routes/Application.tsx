import { Title } from "@solidjs/meta";
import { useNavigate, useParams } from "@solidjs/router";
import { isServer } from "@solidjs/web";
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  isPending,
  Loading,
  refresh,
  Show,
} from "solid-js";

import {
  ChangePopover,
  createMarkFocus,
  MarkLayer,
  markLabel,
  type PlacedMark,
} from "../components/application/ChangeMarks";
import { JobDetails, type StatusMove } from "../components/application/JobDetails";
import { ResumeSheets } from "../components/application/ResumeSheets";
import { Button, LinkButton } from "../components/Button";
import { Dialog } from "../components/Dialog";
import { EmptyState } from "../components/EmptyState";
import { Icon } from "../components/Icon";
import { Menu, type MenuEntry } from "../components/Menu";
import { ApplicationSkeleton } from "../components/Skeleton";
import {
  BOARD_STATUS_LABELS,
  OfferTag,
  OUTCOME_LABELS,
  OUTCOMES,
  OutcomeTag,
  StatusTag,
} from "../components/StatusTag";
import { timeAgo } from "../lib/applications";
import { indexRuns, placeLine, placePoint, textLeft } from "../lib/pdf-marks";
import { type DrawnPage, drawPdf } from "../lib/pdf-pages";
import { toast } from "../lib/toast";
import {
  deleteApplicationById,
  getApplicationPageView,
  keepAllChanges,
  redoChangeLines,
  reopenChanges,
  undoAllChangeLines,
  undoChangeLines,
} from "../server/application-functions";
import type { ApplicationPage, ChangeMark } from "../server/application-page";
import type { ChangeLine } from "../server/data";
import { changeApplication, getDownloadUrl, keepAgentChange } from "../server/functions";
import type { WriteResult } from "../server/pages";

export default function Application() {
  const params = useParams<{ id: string }>();
  const screen = createMemo(() => getApplicationPageView(params.id));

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
              <p>It may have been deleted, or it belongs to another account.</p>
            </EmptyState>
          </>
        }
      >
        {(view) => (
          // A new id is a new screen: nothing from the last application carries over.
          <Show when={view().application.id} keyed>
            <ApplicationScreen
              view={view()}
              pending={isPending(() => screen())}
              reload={() => refresh(screen)}
            />
          </Show>
        )}
      </Show>
    </Loading>
  );
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

function ApplicationScreen(props: {
  view: ApplicationPage;
  pending: boolean;
  reload: () => Promise<unknown>;
}) {
  const navigate = useNavigate();
  const app = () => props.view.application;
  const id = () => app().id;
  const name = () => [app().company, app().role].filter(Boolean).join(", ");

  // ── The pages ──────────────────────────────────────────────────────────────────────────────
  const [pages, setPages] = createSignal<DrawnPage[]>([]);
  const [drawError, setDrawError] = createSignal(false);
  // Drawn in the browser only. The effect is made on the server too, so both sides make the
  // same computations and hydration lines up; only its body is skipped there.
  let drawing = 0;
  const draw = async (pdf: string, current: number) => {
    try {
      const drawn = await drawPdf(pdf);
      if (current !== drawing) return;
      setDrawError(false);
      setPages(drawn);
    } catch {
      if (current === drawing) setDrawError(true);
    }
  };
  createEffect(
    () => props.view.pdf,
    (pdf) => {
      if (isServer) return;
      const current = ++drawing;
      if (pdf) void draw(pdf, current);
      else setPages([]);
    }
  );

  // ── The agent's marks ──────────────────────────────────────────────────────────────────────
  const [settling, setSettling] = createSignal<ReadonlySet<string>>(new Set());
  const [marksHidden, setMarksHidden] = createSignal(false);
  const [open, setOpen] = createSignal<{ mark: ChangeMark; anchor: HTMLElement } | null>(null);
  const [busy, setBusy] = createSignal(false);
  const [announcement, setAnnouncement] = createSignal("");
  const markFocus = createMarkFocus();

  // Marks someone just acted on fade at once; the next view has them gone for real.
  createEffect(
    () => props.view,
    () => {
      setSettling(new Set<string>());
    }
  );

  const marks = () => props.view.marks.filter((mark) => !settling().has(mark.key));
  const index = createMemo(() => indexRuns(pages().flatMap((page) => page.runs)));
  const left = createMemo(() => textLeft(pages().flatMap((page) => page.runs)));
  const placed = createMemo(() => {
    const found: PlacedMark[] = [];
    const missing: ChangeMark[] = [];
    if (pages().length === 0) return { found, missing };
    for (const mark of marks()) {
      const place =
        mark.kind === "reword"
          ? placeLine(index(), mark.newText)
          : placePoint(index(), mark.anchor);
      if (place) found.push({ mark, place });
      else missing.push(mark);
    }
    return { found, missing };
  });

  // The marks are drawn anew when one settles and when the view reloads: focus that was on one
  // (or in its popover) finds its way back.
  createEffect(
    () => (open() ? null : placed()),
    (shown) => {
      if (shown) markFocus.restore();
    }
  );

  const counts = () => ({
    reworded: marks().filter((mark) => mark.kind === "reword").length,
    leftOut: marks().filter((mark) => mark.kind === "leave-out").length,
  });
  const agentLine = () => {
    const { reworded, leftOut } = counts();
    const what = [
      reworded > 0 && `reworded ${plural(reworded, "line")}`,
      leftOut > 0 && `left out ${leftOut}`,
    ]
      .filter(Boolean)
      .join(" and ");
    return what;
  };
  const who = () => marks()[0]?.who ?? "Your agent";
  const newest = () =>
    marks()
      .map((mark) => mark.at)
      .sort()
      .at(-1) ?? "";

  const settle = (keys: string[]) => setSettling(new Set([...settling(), ...keys]));

  /** Runs a write, then reloads. Speaks only when it fails. */
  const run = async <T,>(work: () => Promise<WriteResult<T>>): Promise<T | null> => {
    setBusy(true);
    try {
      const result = await work();
      if (!result.ok) {
        setSettling(new Set<string>());
        toast(result.error, { tone: "error" });
        await props.reload();
        return null;
      }
      await props.reload();
      return result.value;
    } catch {
      setSettling(new Set<string>());
      toast("Couldn’t reach Tailory. Check that it’s running and try again.", { tone: "error" });
      return null;
    } finally {
      setBusy(false);
    }
  };

  const redo = async (lines: ChangeLine[]) => {
    // Undone newest first, so done again oldest first.
    await run(() => redoChangeLines(id(), [...lines].reverse()));
  };

  const undoMark = async (mark: ChangeMark) => {
    setOpen(null);
    settle([mark.key]);
    const done = await run(() => undoChangeLines(id(), [mark.line]));
    if (!done) return;
    toast(mark.kind === "reword" ? "Back to the earlier wording" : "Put back", {
      action: { label: "Redo", run: () => void redo(done.lines) },
    });
  };

  const keepMark = async (mark: ChangeMark) => {
    setOpen(null);
    settle(props.view.marks.filter((other) => other.changeId === mark.changeId).map((m) => m.key));
    if (await run(() => keepAgentChange(mark.changeId))) {
      setAnnouncement(mark.changeLines > 1 ? `Kept ${mark.changeLines} lines.` : "Kept.");
    }
  };

  const editMark = async (mark: ChangeMark & { kind: "reword" }, text: string) => {
    if (!text.trim()) return false;
    const done = await run(() =>
      changeApplication(id(), { type: "reword", itemId: mark.itemId, field: mark.field, text })
    );
    if (done === null) return false;
    setOpen(null);
    return true;
  };

  const keepAll = async () => {
    setOpen(null);
    settle(props.view.marks.map((mark) => mark.key));
    const done = await run(() => keepAllChanges(id()));
    if (!done || done.ids.length === 0) return;
    toast(`Kept ${plural(done.ids.length, "change")}`, {
      action: { label: "Undo", run: () => void run(() => reopenChanges(id(), done.ids)) },
    });
  };

  const undoAll = async () => {
    setOpen(null);
    const agent = who();
    settle(props.view.marks.map((mark) => mark.key));
    const done = await run(() => undoAllChangeLines(id()));
    if (!done || done.lines.length === 0) return;
    toast(`Undid ${plural(done.lines.length, "change")} by ${agent}`, {
      action: { label: "Redo", run: () => void redo(done.lines) },
    });
  };

  // ── Status, fit, archive, delete, download ─────────────────────────────────────────────────
  const statusWords = (status: string, outcome: string | null) =>
    status === "closed" && outcome
      ? `Closed, ${OUTCOME_LABELS[outcome as keyof typeof OUTCOME_LABELS].toLowerCase()}`
      : BOARD_STATUS_LABELS[status as keyof typeof BOARD_STATUS_LABELS];

  const move = async (next: StatusMove) => {
    const before = { status: app().status, outcome: app().outcome, offer: app().offer };
    const statusMoves =
      next.status !== before.status || (next.outcome ?? before.outcome) !== before.outcome;
    const done = await run(() => changeApplication(id(), { type: "status", ...next }));
    if (done === null || !statusMoves) return;
    toast(`Moved to ${statusWords(next.status, next.outcome ?? null)}`, {
      action: {
        label: "Undo",
        run: () => void run(() => changeApplication(id(), { type: "status", ...before })),
      },
    });
  };

  const setFit = (change: { pageTarget?: number | null; autoFit?: boolean }) =>
    run(() => changeApplication(id(), { type: "fit", ...change }));

  const tighten = async () => {
    if ((await setFit({ autoFit: true })) === null) return;
    const page = props.view.page;
    const said = page?.fits
      ? `Fits on ${plural(page.pageTarget ?? 1, "page")}`
      : `Still ${plural(page?.linesOver ?? 0, "line")} over at the tightest`;
    toast(said, {
      action: { label: "Undo", run: () => void setFit({ autoFit: false }) },
    });
  };

  const archive = async () => {
    const archived = !app().archived;
    if ((await run(() => changeApplication(id(), { type: "archive", archived }))) === null) return;
    toast(archived ? "Archived. It’s hidden from the board." : "Back on the board", {
      action: {
        label: "Undo",
        run: () =>
          void run(() => changeApplication(id(), { type: "archive", archived: !archived })),
      },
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
    ...(app().status === "closed"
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
          <h1 class="page-title">{app().company || "No company"}</h1>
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
          <p class="visually-hidden" role="status">
            {announcement()}
          </p>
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
            <Show when={marks().length > 0}>
              <div class="stage-bar">
                <span class="stage-bar__text">
                  <span class="stage-bar__swatch" aria-hidden="true" />
                  <span>
                    <b>{who()}</b> {agentLine()}
                    {" · "}
                    <time datetime={newest()}>{timeAgo(newest())}</time>
                  </span>
                </span>
                <Button
                  size="small"
                  variant="quiet"
                  aria-pressed={marksHidden() ? "true" : "false"}
                  onClick={() => {
                    setOpen(null);
                    setMarksHidden(!marksHidden());
                  }}
                >
                  {marksHidden() ? "Show marks" : "Hide marks"}
                </Button>
                <Button size="small" disabled={busy()} onClick={() => void undoAll()}>
                  Undo all
                </Button>
                <Button
                  size="small"
                  variant="primary"
                  disabled={busy()}
                  onClick={() => void keepAll()}
                >
                  Keep all
                </Button>
              </div>
            </Show>
            <Show when={!marksHidden() && pages().length > 0 && placed().missing.length > 0}>
              <ul class="stage-missing" aria-label="Changes not shown on the page">
                <For each={placed().missing}>
                  {(mark) => (
                    <li>
                      <button
                        type="button"
                        class="stage-missing__item"
                        data-mark={mark.key}
                        onClick={(event) => setOpen({ mark, anchor: event.currentTarget })}
                      >
                        {markLabel(mark)}
                      </button>
                    </li>
                  )}
                </For>
              </ul>
            </Show>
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
              stale={props.pending}
              pageTarget={props.view.page?.pageTarget ?? null}
              fits={props.view.page?.fits ?? true}
              linesOver={props.view.page?.linesOver ?? 0}
              placeholder={
                drawError()
                  ? "The pages couldn’t be drawn. Download the PDF to see them."
                  : undefined
              }
              overlay={(_page, pageIndex) => (
                <Show when={!marksHidden()}>
                  <MarkLayer
                    page={pageIndex}
                    marks={placed().found}
                    textLeft={left()}
                    active={open()?.mark.key ?? null}
                    onOpen={(mark, anchor) => {
                      // A second press on the same mark closes it. Ask the page, not only the
                      // state: after Escape the popover is hidden a task before its toggle event
                      // clears the state, and an Enter in between must open it again.
                      const shown = document.querySelector(".change-pop:popover-open") !== null;
                      setOpen(shown && open()?.mark.key === mark.key ? null : { mark, anchor });
                    }}
                  />
                </Show>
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
              return result.ok;
            } catch {
              return false;
            }
          }}
        />
      </div>

      <ChangePopover
        open={open()}
        busy={busy()}
        onClose={() => setOpen(null)}
        onUndo={(mark) => void undoMark(mark)}
        onKeep={(mark) => void keepMark(mark)}
        onEdit={editMark}
        focus={markFocus}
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
        <p>Its tailored resume, notes and dates go. Your profile stays as it is.</p>
      </Dialog>
    </>
  );
}
