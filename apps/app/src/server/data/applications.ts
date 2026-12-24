import {
  type Application,
  type ApplicationDetails,
  type ApplicationOutcome,
  type ApplicationStatus,
  ApplicationStatusError,
  moveApplication,
  createApplication as newApplication,
  normalizeApplication,
  profileSectionOrder,
  type ResumeSchema,
  type ResumeSectionKey,
  type Rewording,
  type TemplateId,
} from "@tailory/core";

import { type Db, transaction } from "../db";
import { type DataContext, DataError, notFound, sameJson, type Written } from "./context";
import { recordChange, selectChanges, setReview } from "./log";
import { currentResume } from "./profile";
import { effectsStillShowing, hasLineEffects, lineEffects } from "./review";

/** An application as stored, with when it last changed. */
export type ApplicationRecord = Application & { updatedAt: string };

/** What the board filters and sorts on are columns; the rest of the application is `data`. */
type Row = {
  id: string;
  company: string;
  role: string;
  status: ApplicationStatus;
  archived: number;
  createdAt: string;
  updatedAt: string;
  data: string;
};

const toRecord = (stored: unknown): ApplicationRecord => {
  const { archived, data, ...row } = stored as Row;
  return { ...JSON.parse(data), ...row, archived: archived === 1 };
};

const withoutTime = ({ updatedAt: _, ...application }: ApplicationRecord): Application =>
  application;

const readRecord = (db: Db, id: string): ApplicationRecord | null => {
  const row = db.prepare("SELECT * FROM application WHERE id = ?").get(id);
  return row ? toRecord(row) : null;
};

/** Application `id` as the core model has it, or null. */
export const readApplication = (db: Db, id: string): Application | null => {
  const record = readRecord(db, id);
  return record && withoutTime(record);
};

/**
 * Stores `application`, or removes application `id` when it is null, and logs the change. Runs
 * inside the caller's transaction, which has already checked that it changes.
 */
export const writeApplication = (
  ctx: DataContext,
  id: string,
  before: Application | null,
  application: Application | null,
  summary: string,
  undoes: string | null = null
) => {
  const now = new Date().toISOString();
  let record: ApplicationRecord | null = null;
  if (application) {
    const { id: _, company, role, status, archived, createdAt, ...data } = application;
    record = toRecord(
      ctx.db
        .prepare(
          `INSERT OR REPLACE INTO application
             (id, company, role, status, archived, createdAt, updatedAt, data)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`
        )
        .get(id, company, role, status, archived ? 1 : 0, createdAt, now, JSON.stringify(data))
    );
  } else {
    ctx.db.prepare("DELETE FROM application WHERE id = ?").run(id);
  }
  const change = recordChange(
    ctx,
    { kind: "application", id },
    { summary, before, after: application, undoes },
    now
  );
  return { record, change };
};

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
  // Writing a row again gives it the highest rowid, which orders writes in the same millisecond.
  return db
    .prepare("SELECT * FROM application ORDER BY updatedAt DESC, rowid DESC")
    .all()
    .map(toRecord)
    .filter(
      (application) =>
        (statuses === null || statuses.includes(application.status)) &&
        (archived === undefined || application.archived === archived) &&
        [application.company, application.role].some((name) => name.toLowerCase().includes(text))
    );
};

/** The user's application `id`. Throws `not_found` for an id the user doesn't have. */
export const getApplication = ({ db }: Pick<DataContext, "db">, id: string): ApplicationRecord => {
  const record = readRecord(db, id);
  if (!record) throw notFound("Application");
  return record;
};

/**
 * A new application, drafting, that keeps everything in the profile and starts from the
 * profile's section order.
 */
export const createApplication = (
  ctx: DataContext,
  details: Omit<ApplicationDetails, "sectionOrder">,
  summary?: string
): ApplicationRecord =>
  transaction(ctx.db, () => {
    const profile = currentResume(ctx.db);
    const application = normalizeApplication(
      newApplication({ ...details, sectionOrder: profileSectionOrder(profile) }),
      profile
    );
    const { record } = writeApplication(
      ctx,
      application.id,
      null,
      application,
      summary ?? `Created ${label(application)}`
    );
    return record as ApplicationRecord;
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

/**
 * Applies `changes` to an application, normalized against `profile`. Throws `invalid` for a
 * status move that can't happen, such as closing without an outcome.
 */
export const applyChanges = (
  current: Application,
  changes: ApplicationChanges,
  profile: ResumeSchema,
  now = new Date()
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
      next = moveApplication(next, { status, outcome, offer }, now);
    } catch (error) {
      if (error instanceof ApplicationStatusError) throw new DataError("invalid", error.message);
      throw error;
    }
  }
  if (appliedAt !== undefined) next.appliedAt = appliedAt;
  if (closedAt !== undefined) next.closedAt = closedAt;
  return normalizeApplication(next, profile);
};

/**
 * Changes worked out from the application as it is inside the write, for edits that depend on
 * the current value (leave one more item out, move a section). Returns the changes and, if it
 * wants one, the summary to log.
 */
export type ApplicationEdit = (
  current: Application,
  profile: ResumeSchema
) => { changes: ApplicationChanges; summary?: string };

/**
 * Marks kept the agent's pending changes to an application that the user has since changed
 * again, line by line: once every line a change reworded or left out reads differently, the
 * user has reviewed it by editing. Changes to other fields (status, notes) stay pending.
 */
const keepSupersededChanges = (ctx: DataContext, current: Application, profile: ResumeSchema) => {
  const target = { kind: "application", id: current.id } as const;
  for (const row of selectChanges(ctx.db, { target, review: "pending" })) {
    if (!row.before || !row.after) continue;
    const effects = lineEffects(
      normalizeApplication(row.before, profile),
      normalizeApplication(row.after, profile),
      profile
    );
    if (!hasLineEffects(effects)) continue;
    if (hasLineEffects(effectsStillShowing(effects, current, profile))) continue;
    setReview(ctx, row.id, "kept");
  }
};

/**
 * Changes the user's application `id` and logs the change. `changes` may be an edit that reads
 * the current application. Returns it unchanged, with nothing logged, when the changes make no
 * difference. A user's edit that changes every line an agent's pending change touched counts as
 * reviewing that change.
 */
export const updateApplication = (
  ctx: DataContext,
  id: string,
  changes: ApplicationChanges | ApplicationEdit,
  summary?: string
): Written<ApplicationRecord> =>
  transaction(ctx.db, () => {
    const stored = getApplication(ctx, id);
    const before = withoutTime(stored);
    const profile = currentResume(ctx.db);
    const edit =
      typeof changes === "function" ? changes(before, profile) : { changes, summary: undefined };
    const after = applyChanges(before, edit.changes, profile);
    if (sameJson(before, after)) return { ...stored, changed: false };
    const { record } = writeApplication(
      ctx,
      id,
      before,
      after,
      summary ?? edit.summary ?? describeChanges(before, after)
    );
    if (ctx.actor.kind === "user") keepSupersededChanges(ctx, after, profile);
    return { ...(record as ApplicationRecord), changed: true };
  });

/** Deletes the user's application `id`. Its change log stays, so the delete can be undone. */
export const deleteApplication = (ctx: DataContext, id: string, summary?: string): void =>
  transaction(ctx.db, () => {
    const before = readApplication(ctx.db, id);
    if (!before) throw notFound("Application");
    writeApplication(ctx, id, before, null, summary ?? `Deleted ${label(before)}`);
  });
