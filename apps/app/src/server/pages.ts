// What the Applications and Application screens read and write, for one user. The server
// functions in ./functions.ts check who is calling and hand the work here, so this runs in tests
// without a request.

import {
  APPLICATION_OUTCOMES,
  APPLICATION_STATUSES,
  type Day,
  dayOf,
  indexProfileItems,
  isExcludable,
  localDay,
  normalizeNextStep,
  RESUME_SECTION_KEYS,
  type ResumeSchema,
  type Rewording,
  readProfileText,
  sameText,
  TEMPLATE_IDS,
  TEMPLATE_OPTIONS,
  tidyWording,
} from "@tailory/core";
import { z } from "zod";
import { dayIn, dayText, stepText, stepVersion } from "../lib/applications";
import { type Tree, valueAt } from "../lib/edits";
import { agentsOf, conflictTitle, latestOf, quote } from "../lib/review";
import { Clashed, type Conflict, conflictOf } from "./conflicts";
import {
  type ApplicationChanges,
  type ApplicationEdit,
  type ApplicationRecord,
  type ChangeTarget,
  createApplication,
  type DataContext,
  DataError,
  getApplication,
  getProfile,
  listApplications,
  listChanges,
  refuseSent,
  type Source,
  updateApplication,
} from "./data";
import { printedInTurn, printKey } from "./prints";
import type { PageResult } from "./render";
import { itemText, SECTION_LABELS } from "./resume-words";
import {
  APPLICATION_FIELDS,
  type ReviewItem,
  reviewApplication,
  reviewApplications,
  reviewProfile,
} from "./review";

type ReadContext = Pick<DataContext, "db">;

// ── The list ─────────────────────────────────────────────────────────────────────────────────

/** Whose changes to an application wait for the person to keep or undo, and since when. */
export type Waiting = { who: string[]; at: string };

const waitingOf = (items: readonly ReviewItem[] = []): Waiting | null =>
  items.length > 0 ? { who: agentsOf(items), at: latestOf(items) } : null;

export type ApplicationRow = Pick<
  ApplicationRecord,
  | "id"
  | "company"
  | "role"
  | "status"
  | "outcome"
  | "offer"
  | "archived"
  | "postingUrl"
  | "appliedAt"
  | "closedAt"
  | "nextStep"
  | "statusChangedAt"
  | "updatedAt"
> & {
  waiting: Waiting | null;
  /** Differs whenever the resume prints differently; see prints.ts. */
  print: string;
};

/** The rows of the home screen, most recently changed first. Archived ones only when asked. */
export const listApplicationRows = (
  ctx: ReadContext,
  options: { search?: string; showArchived?: boolean } = {}
): ApplicationRow[] => {
  const applications = listApplications(ctx, {
    search: options.search?.slice(0, 200),
    archived: options.showArchived ? undefined : false,
  });
  const waiting = reviewApplications(ctx);
  const { resume: profile } = getProfile(ctx);
  return applications.map((application) => {
    const { id, company, role, status, outcome, offer, archived, statusChangedAt, updatedAt } =
      application;
    const { postingUrl, appliedAt, closedAt, nextStep } = application;
    return {
      id,
      company,
      role,
      status,
      outcome,
      offer,
      archived,
      postingUrl,
      appliedAt,
      closedAt,
      nextStep,
      statusChangedAt,
      updatedAt,
      waiting: waitingOf(waiting[id]),
      print: printKey(profile, application),
    };
  });
};

/**
 * The board: every application, archived ones too, most recently moved first. The page filters
 * by search and archive itself, so typing and the View menu answer at once. Without any, it says
 * whether an agent's changes to the profile wait instead. `today` is the day here, which the page is
 * drawn with until the browser says its own.
 */
export const getBoardView = (ctx: ReadContext) => {
  const rows = listApplicationRows(ctx, { showArchived: true });
  rows.sort(
    (a, b) =>
      Date.parse(b.statusChangedAt) - Date.parse(a.statusChangedAt) ||
      Date.parse(b.updatedAt) - Date.parse(a.updatedAt)
  );
  return {
    rows,
    profileWaits: rows.length === 0 && reviewProfile(ctx).length > 0,
    today: localDay(new Date()),
  };
};

/** How a card's resume prints, as `print` of its row says. */
export type Card = { print: string; pdf: string; page: PageResult };

/** Null for an id the user doesn't have, or a resume with nothing to print. */
export const getCard = async (ctx: ReadContext, id: string): Promise<Card | null> => {
  let application: ApplicationRecord;
  try {
    application = getApplication(ctx, id);
  } catch (error) {
    if (error instanceof DataError) return null;
    throw error;
  }
  const { resume: profile } = getProfile(ctx);
  const { pdf, page } = await printedInTurn(profile, application);
  return pdf === null ? null : { print: printKey(profile, application), pdf, page };
};

// ── Writes ───────────────────────────────────────────────────────────────────────────────────

const text = (max: number, what = "This") =>
  z.string().max(max, `${what} can be up to ${max.toLocaleString("en-US")} characters.`);

export const NOT_VALID = "That change isn't valid.";
export const LINE_GONE = "That bullet isn't in your profile any more.";

const versions = z.array(z.string()).max(10);

/**
 * Whether `now` isn't among the versions of a text that the page has seen: someone else wrote it,
 * or cleared it, and the person chooses.
 */
const isUnseen = (now: string, next: string, seen: readonly string[] = []) =>
  ![next, ...seen].some((version) => sameText(version, now));

/** The job, as it is typed. */
const detailsInput = {
  company: text(200, "The company").trim().min(1, "Enter the company."),
  role: text(200, "The role").trim().min(1, "Enter the role."),
  postingUrl: z.union([
    z.literal(""),
    z.url({ protocol: /^https?$/, error: "Enter a web address." }),
  ]),
  jobDescription: text(100_000, "The job description"),
};

/** What the New application form sends. */
export const newApplicationInput = z.object({
  ...detailsInput,
  postingUrl: detailsInput.postingUrl.optional(),
  jobDescription: detailsInput.jobDescription.optional(),
});

/** A line's new words. */
export const wordingInput = {
  itemId: z.string().max(200),
  field: z.string().max(40),
  text: text(2_000, "A bullet"),
  seen: versions,
};

/** A day of the person's calendar. */
const day = z.string().refine((text) => dayOf(text) === text, "Enter a date.");

/** When it was applied for and closed. Empty clears one. */
const datesInput = {
  appliedAt: z.union([z.literal(""), day], "Enter a date."),
  closedAt: z.union([z.literal(""), day], "Enter a date."),
};

const DATES = ["appliedAt", "closedAt"] as const;
const DETAILS = ["company", "role", "postingUrl", "jobDescription", "notes", ...DATES] as const;

/** One edit from the Application screen. Each saves at once and is logged on its own. */
export const applicationEditInput = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("details"),
    ...z.object({ ...detailsInput, ...datesInput, notes: text(20_000, "Notes") }).partial().shape,
    seen: z.partialRecord(z.enum(DETAILS), versions),
    today: day.optional(),
  }),
  z.object({
    type: z.literal("status"),
    status: z.enum(APPLICATION_STATUSES).optional(),
    outcome: z.enum(APPLICATION_OUTCOMES).nullable().optional(),
    offer: z.boolean().optional(),
    today: day.optional(),
  }),
  z.object({
    type: z.literal("next-step"),
    /** Both together: empty for no day, and both empty to clear the step. */
    nextStep: text(2_000, "The next step"),
    nextStepAt: z.union([z.literal(""), day], "Enter a date."),
    /** The steps the page has seen, as `stepVersion` says them. */
    seen: versions,
  }),
  z.object({ type: z.literal("archive"), archived: z.boolean() }),
  z.object({ type: z.literal("include"), itemId: z.string(), included: z.boolean() }),
  z.object({
    type: z.literal("reword"),
    ...wordingInput,
  }),
  z.object({
    type: z.literal("move-section"),
    section: z.enum(RESUME_SECTION_KEYS),
    /** The section it goes above, or null for the end. Sending it twice moves it once. */
    above: z.enum(RESUME_SECTION_KEYS).nullable(),
  }),
  z.object({ type: z.literal("template"), templateId: z.enum(TEMPLATE_IDS) }),
  z.object({
    type: z.literal("fit"),
    pageTarget: z.number().int().min(1).max(20).nullable().optional(),
    autoFit: z.boolean().optional(),
  }),
]);

export type ApplicationEditInput = z.infer<typeof applicationEditInput>;

/**
 * A result the page can show: done, or what went wrong in words, with the field when one did, and
 * both versions when someone else changed the same thing.
 */
export type WriteResult<T = undefined> =
  | { ok: true; value: T }
  | { ok: false; error: string; field?: string; conflict?: Conflict };

type LineInput = z.infer<z.ZodObject<typeof wordingInput>>;

/** Where the profile has a line. */
export const inProfile = ({ itemId, field }: LineInput): Source => ({
  target: { kind: "profile" },
  read: (resume) =>
    readProfileText(indexProfileItems(resume as unknown as ResumeSchema), itemId, field),
});

/** Where application `id` has its own wording of a line. */
export const inApplication = (id: string, { itemId, field }: LineInput): Source => ({
  target: { kind: "application", id },
  read: (application) => valueAt(application, ["rewordings", `${itemId}/${field}`, "text"]),
});

/** Refuses wording of a line that would replace `now`, from `sources`, unseen. */
export const checkSeen = (line: LineInput, now: string, sources: Source[]) => {
  const { itemId, field, text: yours, seen } = line;
  if (!isUnseen(now, yours, seen)) return;
  const name =
    itemId !== "basics" ? "this bullet" : field === "label" ? "the headline" : "the summary";
  throw new Clashed([{ clash: { name, yours, theirs: now }, sources }]);
};

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The person's day, for the dates a move sets and the ones they give. The browser says it, as its
 * clock can be set to another part of the world than the server's: Windows beside WSL, for one.
 * That is a day apart at most.
 */
const personsDay = (said: Day | undefined): Day => {
  const here = localDay(new Date());
  return said && Math.abs(Date.parse(said) - Date.parse(here)) <= DAY_MS ? said : here;
};

/** The edits an application takes after its resume was sent. */
const STAYS_EDITABLE = new Set<ApplicationEditInput["type"]>([
  "details",
  "status",
  "next-step",
  "archive",
]);

/**
 * Turns one edit into the changes to make to the application as it is in the write, with a
 * summary for the change log.
 */
export const editToChanges =
  (edit: ApplicationEditInput): ApplicationEdit =>
  (current, profile) => {
    if (!STAYS_EDITABLE.has(edit.type)) refuseSent(current);
    switch (edit.type) {
      case "details": {
        const { type: _, seen, today, ...fields } = edit;
        const target: ChangeTarget = { kind: "application", id: current.id };
        const clashes = DETAILS.flatMap((field) => {
          const isDate = field === "appliedAt" || field === "closedAt";
          const theirs = isDate ? dayIn(current[field]) : (current[field] ?? "");
          const yours = fields[field];
          if (yours === undefined || !isUnseen(theirs, yours, seen[field])) return [];
          const said = (value: string) => (isDate && value ? dayText(value) : value);
          const name = APPLICATION_FIELDS[field]?.name ?? field;
          const path = isDate ? ["standing", field] : [field];
          return {
            clash: { name, yours: said(yours), theirs: said(theirs), field, now: theirs },
            sources: [{ target, read: (application: Tree) => valueAt(application, path) }],
          };
        });
        if (clashes.length > 0) throw new Clashed(clashes);
        const changes: ApplicationChanges = { ...fields };
        for (const field of ["postingUrl", ...DATES] as const) {
          if (fields[field] === "") changes[field] = null;
        }
        return { changes, today: personsDay(today) };
      }
      case "status": {
        const { type: _, today, ...move } = edit;
        return { changes: move, today: personsDay(today) };
      }
      case "next-step": {
        const { nextStep, nextStepAt, seen } = edit;
        const yours = normalizeNextStep({ text: nextStep, at: nextStepAt });
        const now = stepVersion(current.nextStep);
        // A closed application's step went with the move, and what is wrong with a new one is said.
        if (current.status !== "closed" && isUnseen(now, stepVersion(yours), seen)) {
          const clash = {
            name: APPLICATION_FIELDS.nextStep?.name ?? "",
            yours: stepText(yours),
            theirs: stepText(current.nextStep),
            now,
          };
          const target: ChangeTarget = { kind: "application", id: current.id };
          const read = (application: Tree) => valueAt(application, ["nextStep"]);
          throw new Clashed([{ clash, sources: [{ target, read }] }]);
        }
        return { changes: { nextStep, nextStepAt: nextStepAt || null } };
      }
      case "archive":
        return { changes: { archived: edit.archived } };
      case "include": {
        const items = indexProfileItems(profile);
        if (!isExcludable(items.get(edit.itemId))) return { changes: {} };
        const excluded = current.excluded.filter((id) => id !== edit.itemId);
        if (!edit.included) excluded.push(edit.itemId);
        const name = quote(itemText(profile, edit.itemId) ?? "");
        return {
          changes: { excluded },
          summary: edit.included ? `Put back ${name}` : `Left out ${name}`,
        };
      }
      case "reword": {
        const items = indexProfileItems(profile);
        const profileText = readProfileText(items, edit.itemId, edit.field);
        if (profileText === null) throw new DataError("invalid", LINE_GONE);
        const isThis = ({ itemId, field }: Rewording) =>
          itemId === edit.itemId && field === edit.field;
        const own = current.rewordings.find(isThis);
        const others = current.rewordings.filter((rewording) => !isThis(rewording));
        // Without wording of its own it prints the profile's: either may have been changed.
        const here = inApplication(current.id, edit);
        if (own) checkSeen(edit, own.text, [here]);
        else checkSeen(edit, profileText, [here, inProfile(edit)]);
        const text = tidyWording(items.get(edit.itemId), edit.text);
        if (own && sameText(own.text, text)) return { changes: {} };
        // Empty, or the profile's own words: go back to the profile.
        if (!text || sameText(text, profileText)) {
          return {
            changes: { rewordings: others },
            summary: `Went back to the profile's wording of ${quote(profileText)}`,
          };
        }
        return {
          changes: {
            rewordings: [
              ...others,
              {
                itemId: edit.itemId,
                field: edit.field,
                text,
                baseText: profileText,
              },
            ],
          },
          summary: `Reworded ${quote(profileText)}`,
        };
      }
      case "move-section": {
        const { section, above } = edit;
        const order = current.sectionOrder.filter((key) => key !== section);
        order.splice(above ? order.indexOf(above) : order.length, 0, section);
        const isUp = order.indexOf(section) < current.sectionOrder.indexOf(section);
        return {
          changes: { sectionOrder: order },
          summary: `Moved ${SECTION_LABELS[section]} ${isUp ? "up" : "down"}`,
        };
      }
      case "template": {
        const label = TEMPLATE_OPTIONS.find((option) => option.id === edit.templateId)?.label;
        return {
          changes: { templateId: edit.templateId },
          summary: `Switched to the ${label ?? edit.templateId} template`,
        };
      }
      case "fit": {
        const changes: ApplicationChanges = {};
        const said: string[] = [];
        if (edit.pageTarget !== undefined && edit.pageTarget !== current.pageTarget) {
          changes.pageTarget = edit.pageTarget;
          said.push(
            edit.pageTarget === null
              ? "Removed the page target"
              : `Set the page target to ${edit.pageTarget} ${edit.pageTarget === 1 ? "page" : "pages"}`
          );
        }
        if (edit.autoFit !== undefined && edit.autoFit !== current.autoFit) {
          changes.autoFit = edit.autoFit;
          said.push(edit.autoFit ? "Turned tightening on" : "Turned tightening off");
        }
        return { changes, summary: said.join("; ") || undefined };
      }
    }
  };

export const failure = (ctx: DataContext, error: unknown): Extract<WriteResult, { ok: false }> => {
  if (error instanceof Clashed) {
    const conflict = conflictOf(ctx, error);
    return { ok: false, error: `${conflictTitle(conflict)}. Save again to use yours.`, conflict };
  }
  if (error instanceof DataError) {
    const said = error.code === "sent" ? `${error.message}.` : error.message;
    return {
      ok: false,
      error: error.code === "not_found" ? "This application no longer exists." : said,
      ...(error.field && { field: error.field }),
    };
  }
  throw error;
};

/** What is wrong with the input, and in which field. */
const invalid = ({ issues: [issue] }: z.ZodError, otherwise: string) => {
  const field = issue?.path[0];
  return {
    ok: false as const,
    error: issue?.message ?? otherwise,
    ...(typeof field === "string" && { field }),
  };
};

export const createApplicationFromForm = (
  ctx: DataContext,
  input: unknown
): WriteResult<{ id: string }> => {
  const parsed = newApplicationInput.safeParse(input);
  if (!parsed.success) return invalid(parsed.error, "Check the form.");
  const { company, role, postingUrl, jobDescription } = parsed.data;
  const record = createApplication(ctx, {
    company,
    role,
    postingUrl: postingUrl || null,
    jobDescription: jobDescription?.trim() || null,
  });
  return { ok: true, value: { id: record.id } };
};

/** What an edit did: the change it logged (null when it changed nothing), and where it stands. */
export type EditOutcome = Pick<
  ApplicationRow,
  "statusChangedAt" | "appliedAt" | "closedAt" | "nextStep" | "waiting"
> & { changeId: string | null };

export const editApplication = (
  ctx: DataContext,
  id: string,
  input: unknown
): WriteResult<EditOutcome> => {
  const parsed = applicationEditInput.safeParse(input, { error: () => NOT_VALID });
  if (!parsed.success) return invalid(parsed.error, NOT_VALID);
  try {
    const record = updateApplication(ctx, id, editToChanges(parsed.data));
    let changeId: string | null = null;
    if (record.changed) {
      const [latest] = listChanges(ctx, { kind: "application", id }, { limit: 1 });
      changeId = latest?.id ?? null;
    }
    return {
      ok: true,
      value: {
        changeId,
        statusChangedAt: record.statusChangedAt,
        appliedAt: record.appliedAt,
        closedAt: record.closedAt,
        nextStep: record.nextStep,
        waiting: waitingOf(reviewApplication(ctx, id)),
      },
    };
  } catch (error) {
    return failure(ctx, error);
  }
};
