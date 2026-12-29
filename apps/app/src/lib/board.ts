// The board's logic, apart from the DOM: which cards show, in which column and order, what a
// move changes, and how a card words its page result.

import {
  APPLICATION_STATUSES,
  type ApplicationOutcome,
  type ApplicationStatus,
  dayOf,
} from "@tailory/core";

import type { ApplicationRow } from "../server/pages";
import { plural } from "./review";

/** The columns, left to right: the way an application moves. */
export const COLUMNS: readonly ApplicationStatus[] = APPLICATION_STATUSES;

/** Whether a card's company or role contains the search, case ignored. */
export const matchesSearch = (row: Pick<ApplicationRow, "company" | "role">, query: string) => {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return true;
  return `${row.company}\n${row.role}`.toLocaleLowerCase().includes(needle);
};

/** A card on its way somewhere: shown in `status` while it is dragged or picked up. */
export type Preview = { id: string; status: ApplicationStatus };

/** The columns where something comes next, which the order says. */
const BY_NEXT_STEP: ReadonlySet<ApplicationStatus> = new Set(["applied", "interviewing"]);

/** Steps with a day by that day, then steps without one, then no step. The rest stays as it was. */
const byNextStep = (a: ApplicationRow, b: ApplicationRow) => {
  // No day is after every day, as "~" is after every digit.
  const [one, other] = [a, b].map(({ nextStep }) =>
    nextStep ? (dayOf(nextStep.at) ?? "~") : "~~"
  ) as [string, string];
  return one < other ? -1 : Number(one > other);
};

/**
 * The cards in each column: those that match the search, archived ones only when shown or
 * searched for, most recently moved first. In Applied and Interviewing the soonest next step comes
 * before that. A card being moved over another column shows where it lands there, as the most
 * recently moved. Over its own column it stays where it is, as nothing would change.
 */
export const columnsOf = (
  rows: readonly ApplicationRow[],
  view: { query: string; showArchived: boolean; preview?: Preview | null }
): Record<ApplicationStatus, ApplicationRow[]> => {
  const columns = Object.fromEntries(COLUMNS.map((status) => [status, []])) as unknown as Record<
    ApplicationStatus,
    ApplicationRow[]
  >;
  const sorted = [...rows].sort(
    (a, b) => Date.parse(b.statusChangedAt) - Date.parse(a.statusChangedAt)
  );
  let moving: ApplicationRow | undefined;
  for (const row of sorted) {
    if (view.preview?.id === row.id && view.preview.status !== row.status) {
      moving = row;
      continue;
    }
    if (row.archived && !view.showArchived && !view.query.trim()) continue;
    if (!matchesSearch(row, view.query)) continue;
    columns[row.status].push(row);
  }
  if (moving && view.preview) columns[view.preview.status].unshift(moving);
  for (const status of BY_NEXT_STEP) columns[status].sort(byNextStep);
  return columns;
};

/** Where a card stands: its status, outcome and offer flag, and the next step, which closing clears. */
export type Standing = Pick<ApplicationRow, "status" | "outcome" | "offer" | "nextStep">;

/**
 * Where a card stands after moving to `status`: closing needs an outcome, opening again clears
 * it, and leaving interviewing clears the offer. Closing clears the next step too. Mirrors core's moveApplication, for the optimistic update.
 */
export const moveTo = (
  from: Standing,
  status: ApplicationStatus,
  outcome: ApplicationOutcome | null = null
): Standing =>
  status === "closed"
    ? { status, outcome: outcome ?? from.outcome, offer: false, nextStep: null }
    : {
        status,
        outcome: null,
        offer: status === "interviewing" && from.offer,
        nextStep: from.nextStep,
      };

/** What a card shows of its page result. */
export type CardPage = {
  pagesNeeded: number;
  pageTarget: number | null;
  fits: boolean;
  linesOver: number;
  lastPageFill: number;
};

/** "1 page", "2 pages", or "3 lines over 1 page". */
export const fitText = (page: CardPage) =>
  page.fits
    ? plural(page.pagesNeeded, "page")
    : `${plural(Math.max(1, page.linesOver), "line")} over ${plural(page.pageTarget ?? 1, "page")}`;
