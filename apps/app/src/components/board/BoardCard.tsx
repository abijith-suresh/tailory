import type { ApplicationStatus } from "@tailory/core";
import { createUniqueId, Show } from "solid-js";

import { fullTime, timeAgo } from "../../lib/applications";
import { COLUMNS } from "../../lib/board";
import { possessive } from "../../lib/review";
import type { ApplicationRow } from "../../server/pages";
import { Icon } from "../Icon";
import { Menu } from "../Menu";
import { BOARD_STATUS_LABELS, OfferTag, OutcomeTag } from "../StatusTag";
import { createCardPrint } from "./card-print";
import { PageFit } from "./PageFit";

export type BoardCardProps = {
  row: ApplicationRow;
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
 * One application on the board: page one of its resume, the company and role, how it ended or
 * an offer, its page result while drafting, when it last moved, and the agent's changes waiting for review.
 * The company is the link to the application; the whole card takes the click.
 */
export function BoardCard(props: BoardCardProps) {
  const name = () => props.row.company || "No company";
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
        <p class="board-card__foot">
          <Show when={props.row.status === "drafting"}>
            <Show when={print()} fallback={<span class="page-fit page-fit--none">Fitting…</span>}>
              {(shown) => <PageFit page={shown().page} />}
            </Show>
          </Show>
          <time
            class="board-card__moved"
            datetime={props.row.statusChangedAt}
            title={`Last moved ${fullTime(props.row.statusChangedAt)}`}
          >
            <span class="visually-hidden">Moved </span>
            {timeAgo(props.row.statusChangedAt)}
          </time>
        </p>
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
