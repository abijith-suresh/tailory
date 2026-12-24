// What the Application page shows and does, for one user: the resume as it prints, how it falls
// on its pages, and the agent's pending changes as marks on its lines. The server functions in
// ./application-functions.ts check who is calling and hand the work here.

import {
  type Application,
  buildResumeRenderModel,
  CONTACT_KEYS,
  contactProfileKey,
  ENTRY_SECTIONS,
  type EntrySection,
  formatDateRange,
  indexProfileItems,
  ResumeExportValidationError,
  type ResumeSchema,
  resolveResumeDesignSettings,
  SUMMARY_KEY,
} from "@tailory/core";
import { z } from "zod";

import {
  type ApplicationRecord,
  type ChangeLine,
  type DataContext,
  DataError,
  deleteApplication,
  getApplication,
  getProfile,
  keepAllChanges,
  listPendingChanges,
  type PendingChange,
  printedText,
  reopenChanges,
  reviseLines,
  undoAllLines,
} from "./data";
import { entryTitle, type WriteResult } from "./pages";
import { fitApplicationResult, type PageResult, printApplication } from "./render";

type ReadContext = Pick<DataContext, "db">;

/**
 * Where a left-out item's margin mark goes: just after the line `text` ends on, or just before
 * the line it starts on. `start` says the text begins a run of its own on the page, such as an
 * entry's title, so a match inside a longer line doesn't count.
 */
export type MarkAnchor = { text: string; edge: "after" | "before"; start: boolean };

type MarkBase = {
  /** Unique on the page. */
  key: string;
  changeId: string;
  /** The agent's name, or "Your agent". */
  who: string;
  at: string;
  /** How many lines the whole change shows. Keep keeps all of them. */
  changeLines: number;
  line: ChangeLine;
};

/** A line the agent reworded: highlighted where `newText` prints. */
export type RewordMark = MarkBase & {
  kind: "reword";
  itemId: string;
  field: string;
  oldText: string;
  newText: string;
};

/** Something the agent left out: a scissors tab in the margin where it was. */
export type LeftOutMark = MarkBase & {
  kind: "leave-out";
  id: string;
  /** "Line", "Entry", "Contact detail" or "Summary". */
  what: string;
  /** What it said. */
  text: string;
  anchor: MarkAnchor;
};

export type ChangeMark = RewordMark | LeftOutMark;

export type ApplicationPage = {
  application: ApplicationRecord;
  page: PageResult | null;
  /** The resume as it prints, base64, or null when there is nothing to print. */
  pdf: string | null;
  /** Why there is no PDF, in words. */
  printError: string | null;
  profileEmpty: boolean;
  /** Over the target with tightening off: whether tightening would fit it. */
  tightenFits: boolean | null;
  marks: ChangeMark[];
  /** Pending changes of the agent's that show nothing on the page, such as a status move. */
  otherPending: number;
};

const str = (value: unknown) => (typeof value === "string" ? value.trim() : "");

type Placed = { id: string; text: string | null; start: boolean };

const CONTACTS = (profile: ResumeSchema) => [
  { key: CONTACT_KEYS.email, text: str(profile.basics.email) },
  { key: CONTACT_KEYS.phone, text: str(profile.basics.phone) },
  {
    key: CONTACT_KEYS.location,
    text: [profile.basics.location?.city, profile.basics.location?.region]
      .map(str)
      .filter(Boolean)
      .join(", "),
  },
  { key: CONTACT_KEYS.url, text: str(profile.basics.url) },
  ...(profile.basics.profiles ?? []).map((link) => ({
    key: contactProfileKey(link.id),
    text: str(link.url) || str(link.username),
  })),
];

/**
 * Every item that can be left out, in the order the page prints it, with the text each prints
 * when it is in. Anchors walk back from a left-out item to the nearest one that prints.
 */
const printOrder = (profile: ResumeSchema, application: Application, resume: ResumeSchema) => {
  const items = indexProfileItems(profile);
  const excluded = new Set(application.excluded);
  // Entry titles as the template prints them, read from its render model.
  const titles = new Map<string, string>();
  const model = buildResumeRenderModel(
    resume,
    resolveResumeDesignSettings({ template: application.templateId })
  );
  for (const section of model.sections) {
    const entries = (resume[section.id as EntrySection] ?? []) as { id: string }[];
    section.entries?.forEach((entry, index) => {
      const id = entries[index]?.id;
      if (id && entry.title) titles.set(id, entry.title);
    });
  }

  const order: Placed[] = [{ id: "basics:name", text: str(profile.basics.name), start: true }];
  for (const contact of CONTACTS(profile)) {
    order.push({ id: contact.key, text: null, start: false });
  }
  for (const key of application.sectionOrder) {
    if (key === "summary") {
      const text = printedText(application, items, "basics", "summary");
      order.push({
        id: SUMMARY_KEY,
        text: excluded.has(SUMMARY_KEY) ? null : str(text),
        start: false,
      });
      continue;
    }
    if (!(ENTRY_SECTIONS as readonly string[]).includes(key)) continue;
    const entries = (profile[key as EntrySection] ?? []) as {
      id: string;
      name?: string;
      language?: string;
      highlights?: { id: string }[];
    }[];
    for (const entry of entries) {
      const out = excluded.has(entry.id);
      const title =
        titles.get(entry.id) ??
        (key === "skills" || key === "interests" ? str(entry.name) : "") ??
        "";
      const label = key === "languages" ? str(entry.language) : title;
      order.push({ id: entry.id, text: out ? null : label || null, start: true });
      for (const bullet of entry.highlights ?? []) {
        const gone = out || excluded.has(bullet.id);
        order.push({
          id: bullet.id,
          text: gone ? null : str(printedText(application, items, bullet.id, "text")) || null,
          start: false,
        });
      }
    }
  }
  return order;
};

const anchorFor = (order: Placed[], id: string): MarkAnchor => {
  const at = order.findIndex((placed) => placed.id === id);
  for (let index = at - 1; index >= 0; index--) {
    const placed = order[index] as Placed;
    if (placed.text) return { text: placed.text, edge: "after", start: placed.start };
  }
  const next = order.slice(at + 1).find((placed) => placed.text);
  if (next?.text) return { text: next.text, edge: "before", start: next.start };
  return { text: (order[0] as Placed).text ?? "", edge: "after", start: true };
};

/** What a left-out item was, for the mark's popover. */
const describeItem = (profile: ResumeSchema, id: string): { what: string; text: string } => {
  if (id === SUMMARY_KEY) return { what: "Summary", text: str(profile.basics.summary) };
  const contact = CONTACTS(profile).find((entry) => entry.key === id);
  if (contact) return { what: "Contact detail", text: contact.text };
  for (const section of ENTRY_SECTIONS) {
    for (const entry of (profile[section] ?? []) as unknown as (Record<string, unknown> & {
      id: string;
      highlights?: { id: string; text: string }[];
    })[]) {
      if (entry.id === id) return { what: "Entry", text: entryTitle(section, entry) || "Untitled" };
      const bullet = entry.highlights?.find((highlight) => highlight.id === id);
      if (bullet) return { what: "Line", text: bullet.text };
    }
  }
  return { what: "Item", text: "" };
};

/**
 * The marks for the agent's pending changes, newest first. Where two changes touched one line,
 * the newer one's mark shows; undoing it brings the older one's back.
 */
export const buildMarks = (
  pending: readonly PendingChange[],
  profile: ResumeSchema,
  application: Application,
  resume: ResumeSchema
): ChangeMark[] => {
  const order = printOrder(profile, application, resume);
  const marks: ChangeMark[] = [];
  const seen = new Set<string>();
  for (const change of pending) {
    const who = change.client ?? "Your agent";
    const changeLines = change.reworded.length + change.leftOut.length;
    for (const line of change.reworded) {
      const key = `reword:${line.itemId}:${line.field}`;
      if (seen.has(key)) continue;
      seen.add(key);
      marks.push({
        key,
        kind: "reword",
        changeId: change.id,
        who,
        at: change.createdAt,
        changeLines,
        line: { changeId: change.id, kind: "reword", itemId: line.itemId, field: line.field },
        ...line,
        // The mark finds this text on the page, where a date prints reformatted.
        ...(/date$/i.test(line.field) ? { newText: formatDateRange(line.newText) ?? "" } : {}),
      });
    }
    for (const item of change.leftOut) {
      const key = `leave-out:${item.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      marks.push({
        key,
        kind: "leave-out",
        changeId: change.id,
        who,
        at: change.createdAt,
        changeLines,
        line: { changeId: change.id, kind: "leave-out", id: item.id },
        id: item.id,
        ...describeItem(profile, item.id),
        anchor: anchorFor(order, item.id),
      });
    }
  }
  return marks;
};

/** Everything the Application page shows. Null when the user has no application `id`. */
export const getApplicationPage = async (
  ctx: ReadContext,
  id: string
): Promise<ApplicationPage | null> => {
  let application: ApplicationRecord;
  try {
    application = getApplication(ctx, id);
  } catch (error) {
    if (error instanceof DataError) return null;
    throw error;
  }
  const { resume: profile, updatedAt } = getProfile(ctx);
  const pending = listPendingChanges(ctx, id);

  let fitted: Awaited<ReturnType<typeof fitApplicationResult>>;
  let pdf: string | null = null;
  let printError: string | null = null;
  try {
    const printed = await printApplication(profile, application);
    fitted = printed;
    pdf = Buffer.from(printed.pdf).toString("base64");
  } catch (error) {
    if (!(error instanceof ResumeExportValidationError)) throw error;
    printError = error.message;
    fitted = await fitApplicationResult(profile, application);
  }

  let tightenFits: boolean | null = null;
  if (pdf && !fitted.page.fits && !application.autoFit) {
    const tight = await fitApplicationResult(profile, { ...application, autoFit: true });
    tightenFits = tight.page.fits;
  }

  const marks = buildMarks(pending, profile, application, fitted.resume);
  const otherPending = pending.filter(
    (change) => change.reworded.length + change.leftOut.length === 0
  ).length;

  return {
    application,
    page: pdf ? fitted.page : null,
    pdf,
    printError,
    profileEmpty: updatedAt === null,
    tightenFits,
    marks,
    otherPending,
  };
};

// ── Reviewing ────────────────────────────────────────────────────────────────────────────────

const changeLine = z.discriminatedUnion("kind", [
  z.object({
    changeId: z.string().max(100),
    kind: z.literal("reword"),
    itemId: z.string().max(200),
    field: z.string().max(100),
  }),
  z.object({
    changeId: z.string().max(100),
    kind: z.literal("leave-out"),
    id: z.string().max(200),
  }),
]);

const changeLines = z.array(changeLine).min(1).max(500);

const failure = (error: unknown): { ok: false; error: string } => {
  if (error instanceof DataError) {
    const messages: Record<DataError["code"], string> = {
      conflict: error.message,
      not_found: "That change is gone. The page shows what is there now.",
      invalid: error.message,
    };
    return { ok: false, error: messages[error.code] };
  }
  throw error;
};

/** Undoes or redoes single lines of the agent's changes, all or none. */
export const reviseChangeLines = (
  ctx: DataContext,
  applicationId: string,
  input: unknown,
  direction: "undo" | "redo"
): WriteResult<{ lines: ChangeLine[] }> => {
  const parsed = changeLines.safeParse(input);
  if (!parsed.success) return { ok: false, error: "That change isn't valid." };
  try {
    reviseLines(ctx, applicationId, parsed.data, direction);
    return { ok: true, value: { lines: parsed.data } };
  } catch (error) {
    return failure(error);
  }
};

/** Undo all: every line the agent's pending changes show, all or none. */
export const undoEveryLine = (
  ctx: DataContext,
  applicationId: string
): WriteResult<{ lines: ChangeLine[] }> => {
  try {
    return { ok: true, value: { lines: undoAllLines(ctx, applicationId) } };
  } catch (error) {
    return failure(error);
  }
};

/** Keep all: every pending change to the application. Answers with their ids, for Undo. */
export const keepEveryChange = (
  ctx: DataContext,
  applicationId: string
): WriteResult<{ ids: string[] }> => {
  try {
    const pending = listPendingChanges(ctx, applicationId);
    keepAllChanges(ctx, { kind: "application", id: applicationId });
    return { ok: true, value: { ids: pending.map((change) => change.id) } };
  } catch (error) {
    return failure(error);
  }
};

/** Takes back a Keep: the changes wait for review again. */
export const reopenKept = (ctx: DataContext, applicationId: string, ids: unknown): WriteResult => {
  const parsed = z.array(z.string().max(100)).max(500).safeParse(ids);
  if (!parsed.success) return { ok: false, error: "That change isn't valid." };
  try {
    reopenChanges(ctx, applicationId, parsed.data);
    return { ok: true, value: undefined };
  } catch (error) {
    return failure(error);
  }
};

/** Deletes the application. Its change log stays. */
export const removeApplication = (ctx: DataContext, id: string): WriteResult => {
  try {
    deleteApplication(ctx, id);
    return { ok: true, value: undefined };
  } catch (error) {
    return failure(error);
  }
};
