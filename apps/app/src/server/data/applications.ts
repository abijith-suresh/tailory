import {
  type Application,
  type ApplicationDetails,
  type ApplicationOutcome,
  type ApplicationStatus,
  ApplicationStatusError,
  type Day,
  dayOf,
  keepResume,
  keptDay,
  localDay,
  moveApplication,
  createApplication as newApplication,
  normalizeApplication,
  normalizeSectionOrder,
  profileSectionOrder,
  type ResumeSchema,
  type ResumeSectionKey,
  type Rewording,
  type TemplateId,
} from "@tailory/core";

import { dayText } from "../../lib/applications";
import { sameJson } from "../../lib/edits";
import { transaction } from "../db";
import { type DataContext, DataError, notFound, type Written } from "./context";
import {
  type ApplicationRecord,
  applicationTree,
  readApplication,
  readApplications,
  readProfile,
  readVersion,
  save,
  writeVersion,
} from "./store";

const targetOf = (id: string) => ({ kind: "application", id }) as const;

const label = (application: Application) =>
  [application.company, application.role].filter(Boolean).join(", ") || "an application";

export type ApplicationFilter = {
  /** Only these statuses. */
  status?: ApplicationStatus | ApplicationStatus[];
  /** Only archived (true) or only active (false) applications; both when omitted. */
  archived?: boolean;
  /** Text the company or role contains, case ignored. */
  search?: string;
};

/** The user's applications, most recently changed first. */
export const listApplications = (
  { db }: Pick<DataContext, "db">,
  { status, archived, search }: ApplicationFilter = {}
): ApplicationRecord[] => {
  const statuses = status === undefined ? null : [status].flat();
  const text = search?.trim().toLowerCase() ?? "";
  return readApplications(db).filter(
    (application) =>
      (statuses === null || statuses.includes(application.status)) &&
      (archived === undefined || application.archived === archived) &&
      [application.company, application.role].some((name) => name.toLowerCase().includes(text))
  );
};

/** The user's application `id`. Throws `not_found` for an id the user doesn't have. */
export const getApplication = ({ db }: Pick<DataContext, "db">, id: string): ApplicationRecord => {
  const record = readApplication(db, id);
  if (!record) throw notFound("Application");
  return record;
};

/**
 * A new application, drafting, that keeps everything in the profile and starts from the
 * profile's section order. An order that waits for review in the profile waits here too, as undoing
 * it there doesn't reach the application.
 */
export const createApplication = (
  ctx: DataContext,
  details: Omit<ApplicationDetails, "sectionOrder">,
  summary?: string
): ApplicationRecord =>
  transaction(ctx.db, () => {
    const { resume: profile } = readProfile(ctx.db);
    const pending = readVersion(ctx.db, { kind: "profile" })?.pending;
    const accepted = profileSectionOrder(pending?.accepted ?? profile);
    const sectionOrder = profileSectionOrder(profile);
    const application = normalizeApplication(
      newApplication({ ...details, sectionOrder: accepted }),
      profile
    );
    const target = targetOf(application.id);
    const tree = applicationTree(application);
    save(ctx, target, null, tree, summary ?? `Created ${label(application)}`);
    if (!sameJson(accepted, sectionOrder)) {
      const by = pending?.made.findLast(({ path }) => path[0] === "sectionOrder");
      const agent: DataContext = { ...ctx, actor: { kind: "agent", client: by?.client ?? null } };
      const created = readVersion(ctx.db, target);
      save(agent, target, created, { ...tree, sectionOrder }, "Changed the section order");
    }
    return getApplication(ctx, application.id);
  });

/** What an update can change. Fields left out keep their value; `id` and `createdAt` never change. */
export type ApplicationChanges = {
  company?: string;
  role?: string;
  postingUrl?: string | null;
  jobDescription?: string | null;
  /**
   * Moves the status and keeps `appliedAt`, `closedAt` and `statusChangedAt` in step, unless
   * those dates are given too. Closing needs an `outcome`, unless the application has one.
   */
  status?: ApplicationStatus;
  /** How a closed application ended. Refused while it is open. */
  outcome?: ApplicationOutcome | null;
  /** An offer waiting on the user's answer. Refused unless interviewing. */
  offer?: boolean;
  archived?: boolean;
  /** Any date, kept as its day; null clears it. Refused where `checkDates` says it can't be. */
  appliedAt?: string | null;
  closedAt?: string | null;
  notes?: string;
  excluded?: string[];
  rewordings?: Rewording[];
  sectionOrder?: ResumeSectionKey[];
  templateId?: TemplateId;
  pageTarget?: number | null;
  autoFit?: boolean;
};

const FIELD_NAMES: Record<keyof ApplicationChanges, string> = {
  company: "company",
  role: "role",
  postingUrl: "posting URL",
  jobDescription: "job description",
  status: "status",
  outcome: "outcome",
  offer: "offer",
  archived: "archived",
  appliedAt: "applied date",
  closedAt: "closed date",
  notes: "notes",
  excluded: "left-out items",
  rewordings: "wording",
  sectionOrder: "section order",
  templateId: "template",
  pageTarget: "page target",
  autoFit: "fitting",
};

const STATUS_FIELDS = new Set<string>(["status", "outcome", "offer", "appliedAt", "closedAt"]);

const where = (application: Application) =>
  application.status === "closed" ? `closed (${application.outcome})` : application.status;

const describeChanges = (before: Application, after: Application) => {
  const changed = (Object.keys(FIELD_NAMES) as (keyof ApplicationChanges)[]).filter(
    (key) => !sameJson(before[key], after[key])
  );
  if (changed.length === 1 && changed[0] === "archived") {
    return `${after.archived ? "Archived" : "Unarchived"} ${label(after)}`;
  }
  if (changed.length === 1 && changed[0] === "offer") {
    return after.offer
      ? `Marked an offer from ${label(after)}`
      : `Cleared the offer flag of ${label(after)}`;
  }
  if (
    (changed.includes("status") || changed.includes("outcome")) &&
    changed.every((key) => STATUS_FIELDS.has(key))
  ) {
    return `Moved ${label(after)} to ${where(after)}`;
  }
  return `Changed the ${changed.map((key) => FIELD_NAMES[key]).join(", ")} of ${label(after)}`;
};

type Dates = Pick<ApplicationChanges, "appliedAt" | "closedAt">;

/**
 * Refuses dates that can't be, whoever gives them: one the status has none of, one still to come,
 * and closing before applying. What is `given` is checked, and not what was there before.
 */
const checkDates = (next: Application, given: Dates, today: Day) => {
  const refuse = (field: keyof Dates, message: string): never => {
    throw new DataError("invalid", message, field);
  };
  if (given.appliedAt && next.status === "drafting") {
    refuse(
      "appliedAt",
      "An application has no applied date while drafting. Set its status too, or leave it out."
    );
  }
  if (given.closedAt && next.status !== "closed") {
    refuse(
      "closedAt",
      "Only a closed application has a closed date. Set the status to closed too, or leave it out."
    );
  }
  for (const field of ["appliedAt", "closedAt"] as const) {
    const day = dayOf(given[field]);
    if (given[field] && !day) refuse(field, `The ${FIELD_NAMES[field]} isn't a date.`);
    if (day && day > today) {
      refuse(field, `The ${FIELD_NAMES[field]}, ${dayText(day)}, is in the future.`);
    }
  }
  const [applied, closed] = [dayOf(next.appliedAt), dayOf(next.closedAt)];
  if ((given.appliedAt || given.closedAt) && applied && closed && closed < applied) {
    refuse(
      given.closedAt ? "closedAt" : "appliedAt",
      `The closed date, ${dayText(closed)}, is before the applied date, ${dayText(applied)}.`
    );
  }
};

const kept = (date: string | null) => {
  const day = dayOf(date);
  return day && keptDay(day);
};

/**
 * Applies `changes` to an application, normalized against `profile`, and keeps what it prints when
 * it leaves drafting. `today` is the person's day, for the dates a move sets. Throws `invalid` for
 * a status move that can't happen, such as closing without an outcome, and for dates that can't be.
 */
export const applyChanges = (
  current: Application,
  changes: ApplicationChanges,
  profile: ResumeSchema,
  today = localDay(new Date())
): Application => {
  const { status, outcome, offer, appliedAt, closedAt, ...rest } = changes;
  let next: Application = {
    ...current,
    ...rest,
    id: current.id,
    createdAt: current.createdAt,
    statusChangedAt: current.statusChangedAt,
  };
  if (status !== undefined || outcome !== undefined || offer !== undefined) {
    try {
      next = moveApplication(next, { status, outcome, offer }, new Date(), today);
    } catch (error) {
      if (error instanceof ApplicationStatusError) throw new DataError("invalid", error.message);
      throw error;
    }
  }
  if (appliedAt !== undefined) next.appliedAt = kept(appliedAt);
  if (closedAt !== undefined) next.closedAt = kept(closedAt);
  // Closed on an earlier day than the move, it was applied for by then.
  const moved = current.status === "drafting" && appliedAt === undefined;
  const [applied, closed] = [dayOf(next.appliedAt), dayOf(next.closedAt)];
  if (moved && applied && closed && closed < applied) next.appliedAt = next.closedAt;
  checkDates(next, { appliedAt, closedAt }, today);
  if (rest.sectionOrder) {
    next.sectionOrder = normalizeSectionOrder(rest.sectionOrder, current.sectionOrder);
  }
  const after = normalizeApplication(next, profile);
  if (after.status === "drafting" || after.sent) return after;
  return { ...after, sent: keepResume(profile, after) };
};

/**
 * Changes worked out from the application as it is inside the write, for edits that depend on
 * the current value (leave one more item out, move a section). Returns the changes and, if it
 * has them, the summary to log and the person's day.
 */
export type ApplicationEdit = (
  current: Application,
  profile: ResumeSchema
) => { changes: ApplicationChanges; summary?: string; today?: Day };

/**
 * Changes the user's application `id` and logs the change. `changes` may be an edit that reads
 * the current application. Returns it unchanged, with nothing logged, when the changes make no
 * difference.
 */
export const updateApplication = (
  ctx: DataContext,
  id: string,
  changes: ApplicationChanges | ApplicationEdit,
  summary?: string
): Written<ApplicationRecord> =>
  transaction(ctx.db, () => {
    const stored = getApplication(ctx, id);
    const { updatedAt: _, ...before } = stored;
    const { resume: profile } = readProfile(ctx.db);
    const edit: ReturnType<ApplicationEdit> =
      typeof changes === "function" ? changes(before, profile) : { changes };
    const after = applyChanges(before, edit.changes, profile, edit.today);
    if (sameJson(before, after)) return { ...stored, changed: false };
    save(
      ctx,
      targetOf(id),
      readVersion(ctx.db, targetOf(id)),
      applicationTree(after),
      summary ?? edit.summary ?? describeChanges(before, after)
    );
    return { ...getApplication(ctx, id), changed: true };
  });

/** Deletes the user's application `id`. Its change log stays, so the delete can be undone. */
export const deleteApplication = (ctx: DataContext, id: string, summary?: string): void =>
  transaction(ctx.db, () => {
    const application = getApplication(ctx, id);
    writeVersion(
      ctx,
      targetOf(id),
      readVersion(ctx.db, targetOf(id)),
      null,
      summary ?? `Deleted ${label(application)}`
    );
  });
