import { type ApplicationStatus, type Day, dayOf } from "@tailory/core";
import { createUniqueId, Show } from "solid-js";

import { daysAgo, dayText, stepDayText } from "../../lib/applications";
import { COLUMNS } from "../../lib/board";
import { possessive } from "../../lib/review";
import type { ApplicationRow } from "../../server/pages";
import type { StepTask } from "../application/EditNextStep";
import { Icon } from "../Icon";
import { Menu } from "../Menu";
import { BOARD_STATUS_LABELS, OfferTag, OutcomeTag } from "../StatusTag";
import { createCardPrint } from "./card-print";
import { PageFit } from "./PageFit";

export type BoardCardProps = {
  row: ApplicationRow;
  /** The day it is where the person is. */
  today: Day;
  /** Picked up with the keyboard. */
  lifted: boolean;
  /** Being dragged: the card is the gap the ghost lands in. */
  slot: boolean;
  /** The id of the text explaining how to move cards. */
  describedBy: string;
  onPointerDown: (event: PointerEvent) => void;
  onLinkKeyDown: (event: KeyboardEvent) => void;
  onLinkClick: (event: MouseEvent) => void;
  onOpen: () => void;
  onDetails: () => void;
  onStep: (task: StepTask) => void;
  onMove: (status: ApplicationStatus) => void;
  onArchive: (archived: boolean) => void;
  onOffer: (offer: boolean) => void;
};

/** Whose changes wait, in words that fit a card. The application names them all. */
const changesFrom = (who: readonly string[]) =>
  who.length === 1
    ? `${possessive(who[0] as string)} changes to review`
    : `Changes from ${who.length} agents`;

export const cardLinkSelector = (id: string) => `[data-flip-key="${id}"] .board-card__link`;

/**
 * One application on the board: page one of its resume, the company and role, how it ended or an
 * offer, the next step, and the agent's changes waiting for review. While drafting it has its page
 * result; sent without a next step, when it was applied for; closed, when it closed.
 * The company is the link to the application; the whole card takes the click.
 */
export function BoardCard(props: BoardCardProps) {
  const name = () => props.row.company || "No company";
  const step = () => (props.row.status === "closed" ? null : props.row.nextStep);
  /** The day that says where it stands when nothing comes next. */
  const last = () => {
    const { status, appliedAt, closedAt } = props.row;
    if (status === "drafting" || step()) return null;
    const [label, day] =
      status === "closed" ? ["Closed", dayOf(closedAt)] : ["Applied", dayOf(appliedAt)];
    return day ? { label, day } : null;
  };
  const thumbId = createUniqueId();
  const print = createCardPrint(() => props.row, thumbId);
  return (
    <li
      class={[
        "board-card",
        {
          "board-card--archived": props.row.archived,
          "board-card--lifted": props.lifted,
          "board-card--slot": props.slot,
        },
      ]}
      data-flip-key={props.row.id}
      onPointerDown={(event) => props.onPointerDown(event)}
    >
      {/* Page one of the resume, small. Blank paper until it is drawn. */}
      <span class="board-thumb" id={thumbId} aria-hidden="true">
        <Show when={print()?.picture}>{(url) => <img src={url()} alt="" draggable={false} />}</Show>
      </span>
      <div class="board-card__body">
        <h3 class="board-card__company">
          <a
            class="board-card__link"
            href={`/applications/${props.row.id}`}
            aria-describedby={props.describedBy}
            aria-roledescription={props.lifted ? "picked-up card" : undefined}
            draggable={false}
            onKeyDown={(event) => props.onLinkKeyDown(event)}
            onClick={(event) => props.onLinkClick(event)}
          >
            {name()}
          </a>
        </h3>
        <p class="board-card__role">{props.row.role}</p>
        <Show when={props.row.archived || props.row.offer || props.row.outcome}>
          <p class="board-card__tags">
            <Show when={props.row.status === "closed" && props.row.outcome}>
              {(outcome) => <OutcomeTag outcome={outcome()} />}
            </Show>
            <Show when={props.row.offer && props.row.status !== "closed"}>
              <OfferTag />
            </Show>
            <Show when={props.row.archived}>
              <span class="tag">Archived</span>
            </Show>
          </p>
        </Show>
        <Show when={step()}>
          {(next) => (
            <p class="board-card__step">
              <span class="board-card__step-text" title={next().text}>
                {next().text}
              </span>
              <Show when={dayOf(next().at)}>
                {(day) => (
                  <>
                    <span class="visually-hidden">, </span>
                    <time class="board-card__step-day" datetime={day()} title={dayText(day())}>
                      {stepDayText(day(), props.today)}
                    </time>
                  </>
                )}
              </Show>
            </p>
          )}
        </Show>
        <Show when={props.row.status === "drafting"}>
          <p class="board-card__foot">
            <Show when={print()} fallback={<span class="page-fit page-fit--none">Fitting…</span>}>
              {(shown) => <PageFit page={shown().page} />}
            </Show>
          </p>
        </Show>
        <Show when={last()}>
          {(shown) => (
            <p class="board-card__foot">
              <time
                datetime={shown().day}
                title={`${shown().label} ${dayText(shown().day)}`}
              >{`${shown().label} ${daysAgo(shown().day, props.today)}`}</time>
            </p>
          )}
        </Show>
      </div>
      <Show when={props.row.waiting}>
        {(waiting) => (
          <p class="board-card__agent">
            <span>{changesFrom(waiting().who)}</span>
          </p>
        )}
      </Show>
      <Menu
        triggerClass="board-card__more"
        triggerLabel={`Actions for ${name()}`}
        trigger={<Icon name="more" />}
        align="end"
        items={[
          { label: "Open", onSelect: () => props.onOpen() },
          { label: "Edit details", onSelect: () => props.onDetails() },
          ...(props.row.status === "closed"
            ? []
            : [
                {
                  label: step() ? "Change next step" : "Set next step",
                  onSelect: () => props.onStep("edit"),
                },
              ]),
          ...(step() ? [{ label: "Clear next step", onSelect: () => props.onStep("clear") }] : []),
          { kind: "separator" },
          { kind: "label", label: "Move to" },
          ...COLUMNS.map((status) => ({
            kind: "checkbox" as const,
            label: BOARD_STATUS_LABELS[status],
            checked: props.row.status === status,
            onChange: () => {
              if (props.row.status !== status) props.onMove(status);
            },
          })),
          { kind: "separator" },
          // Only an interview can bring an offer.
          ...(props.row.status === "interviewing"
            ? [
                {
                  kind: "checkbox" as const,
                  label: "Offer",
                  checked: props.row.offer,
                  onChange: (offer: boolean) => props.onOffer(offer),
                },
              ]
            : []),
          props.row.archived
            ? { label: "Unarchive", onSelect: () => props.onArchive(false) }
            : { label: "Archive", onSelect: () => props.onArchive(true) },
        ]}
      />
    </li>
  );
}
