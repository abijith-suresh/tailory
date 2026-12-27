// What the Applications and Application screens read and write, for one user. The server
// functions in ./functions.ts check who is calling and hand the work here, so this runs in tests
// without a request.

import {
  APPLICATION_OUTCOMES,
  APPLICATION_STATUSES,
  indexProfileItems,
  isExcludable,
  RESUME_SECTION_KEYS,
  ResumeExportValidationError,
  type ResumeSchema,
  type ResumeSectionKey,
  readProfileText,
  sameText,
  TEMPLATE_IDS,
  TEMPLATE_OPTIONS,
  tidyWording,
} from "@tailory/core";
import { z } from "zod";
import { agentsOf, latestOf, quote } from "../lib/review";
import {
  type ApplicationChanges,
  type ApplicationEdit,
  type ApplicationRecord,
  createApplication,
  type DataContext,
  DataError,
  getApplication,
  getProfile,
  listApplications,
  listChanges,
  updateApplication,
} from "./data";
import { fitApplicationResult, type PageResult, printApplication } from "./render";
import { itemText, SECTION_LABELS, str } from "./resume-words";
import { type ReviewItem, reviewApplication, reviewApplications } from "./review";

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
  | "statusChangedAt"
  | "updatedAt"
> & {
  waiting: Waiting | null;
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
  return applications.map(
    ({ id, company, role, status, outcome, offer, archived, statusChangedAt, updatedAt }) => ({
      id,
      company,
      role,
      status,
      outcome,
      offer,
      archived,
      statusChangedAt,
      updatedAt,
      waiting: waitingOf(waiting[id]),
    })
  );
};

/**
 * The board: every application, archived ones too, most recently moved first. The page filters
 * by search and archive itself, so typing and the View menu answer at once.
 */
export const getBoardView = (ctx: ReadContext) => {
  const rows = listApplicationRows(ctx, { showArchived: true });
  rows.sort(
    (a, b) =>
      Date.parse(b.statusChangedAt) - Date.parse(a.statusChangedAt) ||
      Date.parse(b.updatedAt) - Date.parse(a.updatedAt)
  );
  return { rows };
};

// Fitting measures the resume with pdfmake, ~100 ms or more each, so the list's page results are
// kept per process. The key holds both change times, so an edit to either misses the cache.
const PAGE_CACHE_SIZE = 500;
const pageCache = new Map<string, PageResult>();

const cachedPage = async (
  profile: { resume: ResumeSchema; updatedAt: string | null },
  application: ApplicationRecord
) => {
  const key = `${application.id}|${application.updatedAt}|${profile.updatedAt ?? ""}`;
  const hit = pageCache.get(key);
  if (hit) {
    // Refresh its place, so the cache drops the least recently used.
    pageCache.delete(key);
    pageCache.set(key, hit);
    return hit;
  }
  const { page } = await fitApplicationResult(profile.resume, application);
  pageCache.set(key, page);
  if (pageCache.size > PAGE_CACHE_SIZE) {
    pageCache.delete(pageCache.keys().next().value as string);
  }
  return page;
};

/** The page result of each of the user's applications in `ids`; ids they don't have are left out. */
export const listPageResults = async (
  ctx: ReadContext,
  ids: readonly string[]
): Promise<Record<string, PageResult>> => {
  const wanted = new Set(ids.slice(0, 500));
  if (wanted.size === 0) return {};
  const profile = getProfile(ctx);
  const applications = listApplications(ctx);
  const results: Record<string, PageResult> = {};
  for (const application of applications) {
    if (wanted.has(application.id))
      results[application.id] = await cachedPage(profile, application);
  }
  return results;
};

// The board draws page one of each card's PDF. Printing costs as much as fitting, so the PDFs
// are kept too, fewer of them, under the same key.
const PDF_CACHE_SIZE = 100;
const pdfCache = new Map<string, string>();

/**
 * The PDF of the user's application `id` as it prints, base64, for the board's thumbnail. Null
 * for an id the user doesn't have, or a resume with nothing to print.
 */
export const getApplicationPdf = async (ctx: ReadContext, id: string): Promise<string | null> => {
  let application: ApplicationRecord;
  try {
    application = getApplication(ctx, id);
  } catch (error) {
    if (error instanceof DataError) return null;
    throw error;
  }
  const profile = getProfile(ctx);
  const key = `${application.id}|${application.updatedAt}|${profile.updatedAt ?? ""}`;
  const hit = pdfCache.get(key);
  if (hit) {
    pdfCache.delete(key);
    pdfCache.set(key, hit);
    return hit;
  }
  let printed: Awaited<ReturnType<typeof printApplication>>;
  try {
    printed = await printApplication(profile.resume, application);
  } catch (error) {
    if (error instanceof ResumeExportValidationError) return null;
    throw error;
  }
  const pdf = Buffer.from(printed.pdf).toString("base64");
  pdfCache.set(key, pdf);
  pageCache.set(key, printed.page);
  if (pdfCache.size > PDF_CACHE_SIZE) pdfCache.delete(pdfCache.keys().next().value as string);
  return pdf;
};

// ── Writes ───────────────────────────────────────────────────────────────────────────────────

const text = (max: number) => z.string().max(max);

/** What the New application form sends. */
export const newApplicationInput = z.object({
  company: text(200).trim().min(1, "Enter the company."),
  role: text(200).trim().min(1, "Enter the role."),
  postingUrl: z
    .union([z.literal(""), z.url({ protocol: /^https?$/, error: "Enter a web address." })])
    .optional(),
  jobDescription: text(100_000).optional(),
});

/** One edit from the Application screen. Each saves at once and is logged on its own. */
export const applicationEditInput = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("details"),
    company: text(200).trim().min(1).optional(),
    role: text(200).trim().min(1).optional(),
    postingUrl: z
      .union([z.literal(""), z.url({ protocol: /^https?$/ })])
      .nullable()
      .optional(),
    jobDescription: text(100_000).nullable().optional(),
    notes: text(20_000).optional(),
  }),
  z.object({
    type: z.literal("status"),
    status: z.enum(APPLICATION_STATUSES).optional(),
    outcome: z.enum(APPLICATION_OUTCOMES).nullable().optional(),
    offer: z.boolean().optional(),
  }),
  z.object({ type: z.literal("archive"), archived: z.boolean() }),
  z.object({ type: z.literal("include"), itemId: z.string(), included: z.boolean() }),
  z.object({
    type: z.literal("reword"),
    itemId: z.string(),
    field: z.string(),
    text: text(2_000),
  }),
  z.object({
    type: z.literal("move-section"),
    section: z.enum(RESUME_SECTION_KEYS),
    direction: z.union([z.literal(-1), z.literal(1)]),
  }),
  z.object({ type: z.literal("template"), templateId: z.enum(TEMPLATE_IDS) }),
  z.object({
    type: z.literal("fit"),
    pageTarget: z.number().int().min(1).max(20).nullable().optional(),
    autoFit: z.boolean().optional(),
  }),
]);

export type ApplicationEditInput = z.infer<typeof applicationEditInput>;

/** A result the page can show: done, or what went wrong in words, and which field when one did. */
export type WriteResult<T = undefined> =
  | { ok: true; value: T }
  | { ok: false; error: string; field?: string };

/**
 * Turns one edit into the changes to make to the application as it is in the write, with a
 * summary for the change log.
 */
export const editToChanges =
  (edit: ApplicationEditInput): ApplicationEdit =>
  (current, profile) => {
    switch (edit.type) {
      case "details": {
        const { type: _, ...fields } = edit;
        const changes: ApplicationChanges = { ...fields };
        if (fields.postingUrl === "") changes.postingUrl = null;
        return { changes };
      }
      case "status": {
        const { type: _, ...move } = edit;
        return { changes: move };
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
        if (profileText === null) return { changes: {} };
        const others = current.rewordings.filter(
          (rewording) => !(rewording.itemId === edit.itemId && rewording.field === edit.field)
        );
        const text = tidyWording(items.get(edit.itemId), edit.text);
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
        // Moves past sections with nothing to print, so each press visibly moves it one place.
        const resumeHas = (key: ResumeSectionKey) =>
          key === "summary"
            ? Boolean(str(profile.basics.summary) || str(profile.basics.label))
            : (profile[key] ?? []).length > 0;
        const order = [...current.sectionOrder];
        const from = order.indexOf(edit.section);
        let to = from + edit.direction;
        while (to >= 0 && to < order.length && !resumeHas(order[to] as ResumeSectionKey)) {
          to += edit.direction;
        }
        if (from < 0 || to < 0 || to >= order.length) return { changes: {} };
        order.splice(from, 1);
        order.splice(to, 0, edit.section);
        return {
          changes: { sectionOrder: order },
          summary: `Moved ${SECTION_LABELS[edit.section]} ${edit.direction < 0 ? "up" : "down"}`,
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

const failure = (error: unknown): { ok: false; error: string } => {
  if (error instanceof DataError) {
    return {
      ok: false,
      error: error.code === "not_found" ? "This application no longer exists." : error.message,
    };
  }
  throw error;
};

export const createApplicationFromForm = (
  ctx: DataContext,
  input: unknown
): WriteResult<{ id: string }> => {
  const parsed = newApplicationInput.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = issue?.path[0];
    return {
      ok: false,
      error: issue?.message ?? "Check the form.",
      ...(typeof field === "string" ? { field } : {}),
    };
  }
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
export type EditOutcome = {
  changeId: string | null;
  statusChangedAt: string;
  waiting: Waiting | null;
};

export const editApplication = (
  ctx: DataContext,
  id: string,
  input: unknown
): WriteResult<EditOutcome> => {
  const parsed = applicationEditInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "That change isn't valid." };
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
        waiting: waitingOf(reviewApplication(ctx, id)),
      },
    };
  } catch (error) {
    return failure(error);
  }
};
