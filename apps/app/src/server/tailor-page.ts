// What the Tailor page reads and writes, for one user, on top of the data layer. The "use server"
// functions in tailor-functions.ts check who is calling and hand these a context that acts as
// that user, so this runs in tests without a request. Edits to the application itself go through
// changeApplication (pages.ts), as on the Application page.

import {
  type Application,
  ENTRY_SECTIONS,
  type FitTrailStep,
  indexProfileItems,
  listLines,
  normalizeApplication,
  RESUME_SECTION_KEYS,
  type ResumeSchema,
  SUMMARY_KEY,
  sameText,
  tidyWording,
  writeProfileText,
} from "@tailory/core";
import { z } from "zod";

import { quote } from "../lib/review";
import {
  type ApplicationRecord,
  type DataContext,
  DataError,
  getApplication,
  getProfile,
  refuseSent,
  updateProfile,
} from "./data";
import {
  checkSeen,
  editApplication,
  failure,
  inApplication,
  inProfile,
  LINE_GONE,
  NOT_VALID,
  type WriteResult,
  wordingInput,
} from "./pages";
import { applicationFitTrail, printApplicationPreview, type TailoredPreview } from "./render";
import { entriesOf, movedSection } from "./resume-words";
import { type ReviewItem, reviewApplication } from "./review";

type ReadContext = Pick<DataContext, "db">;

/** An agent's change that waits, and the part of Tailor it is in. Null for one in none of them. */
export type TailorChange = ReviewItem & { pane: string | null };

/** Everything the Tailor page starts from. */
export type TailorState = {
  application: ApplicationRecord;
  /** The profile the application takes its entries and wording from. */
  profile: ResumeSchema;
  /** What agents changed that waits. Tailor says so; it is answered on the application's page. */
  review: TailorChange[];
};

const JOB_FIELDS: ReadonlySet<string> = new Set([
  "company",
  "role",
  "postingUrl",
  "jobDescription",
]);

const paneOf = (item: ReviewItem, profile: ResumeSchema): string | null => {
  const [key = "", id = ""] = item.path;
  if (JOB_FIELDS.has(key)) return "job";
  if (key === "sectionOrder") return movedSection(item) ?? null;
  const itemId = item.wording?.itemId ?? (key === "excluded" ? id : null);
  if (itemId === null) return null;
  if (itemId === SUMMARY_KEY || item.wording?.field === "summary") return "summary";
  const section = ENTRY_SECTIONS.find((name) =>
    entriesOf(profile, name).some(
      (entry) =>
        entry.id === itemId ||
        entry.highlights?.some((line) => line.id === itemId) ||
        listLines(name, entry).some((line) => line.id === itemId)
    )
  );
  // The contact details and the headline.
  return section ?? "basics";
};

/** The application and the profile, or null when the user has no application `id`. */
export const loadTailor = (ctx: ReadContext, id: string): TailorState | null => {
  let application: ApplicationRecord;
  try {
    application = getApplication(ctx, id);
  } catch (error) {
    if (error instanceof DataError) return null;
    throw error;
  }
  const { resume } = getProfile(ctx);
  const review = reviewApplication(ctx, id).map((item) => ({
    ...item,
    pane: paneOf(item, resume),
  }));
  return { application, profile: resume, review };
};

/** What the page has of the application's tailoring, saved or not. */
export const tailorDraftInput = z.object({
  excluded: z.array(z.string().max(200)).max(5_000),
  rewordings: z
    .array(
      z.object({
        itemId: z.string().max(200),
        field: z.string().max(40),
        text: z.string().max(2_000),
        baseText: z.string().max(2_000).optional(),
      })
    )
    .max(2_000),
  sectionOrder: z.array(z.enum(RESUME_SECTION_KEYS)).max(RESUME_SECTION_KEYS.length),
  pageTarget: z.number().int().min(1).max(20).nullable(),
  autoFit: z.boolean(),
});

export type TailorDraft = z.infer<typeof tailorDraftInput>;

/** The preview, and with `trail`, the measured steps towards the target for the fit moment. */
export type TailorPreview = TailoredPreview & { trail: FitTrailStep[] | null };

/**
 * The application printed as the page has it, saved or not, against the stored profile. With
 * `trail`, also every step from as designed until one fits, measured. Nothing is written. Null
 * for an id the user doesn't have, or a draft that isn't valid.
 */
export const previewTailor = async (
  ctx: ReadContext,
  id: string,
  draft: unknown,
  options: { trail?: boolean } = {}
): Promise<TailorPreview | null> => {
  const parsed = tailorDraftInput.safeParse(draft);
  if (!parsed.success) return null;
  const state = loadTailor(ctx, id);
  if (!state) return null;
  const application: Application = normalizeApplication(
    { ...state.application, ...parsed.data },
    state.profile
  );
  const [printed, trail] = await Promise.all([
    printApplicationPreview(state.profile, application),
    options.trail ? applicationFitTrail(state.profile, application) : Promise.resolve(null),
  ]);
  return { ...printed, trail };
};

/** The fields a line can be reworded in from Tailor and saved back to the profile. */
const PROFILE_FIELDS: Record<string, readonly string[]> = {
  highlight: ["text"],
  list: ["text"],
  basics: ["label", "summary"],
};

/**
 * "Save to profile too": puts new wording of a line (a bullet, the headline or the summary) in
 * the profile, logged as the user's change to the profile, and drops this application's own
 * wording of it, which the profile now has. Other applications keep theirs, now stale.
 */
export const rewordInProfile = (
  ctx: DataContext,
  applicationId: string,
  input: unknown
): WriteResult => {
  const parsed = z.object(wordingInput).safeParse(input, { error: () => NOT_VALID });
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? NOT_VALID };
  const line = parsed.data;
  const { itemId, field, seen } = line;
  const text = line.text.trim();
  if (!text) return { ok: false, error: "A bullet can't be empty in the profile." };

  const state = loadTailor(ctx, applicationId);
  if (!state) return { ok: false, error: "This application no longer exists." };
  const item = indexProfileItems(state.profile).get(itemId);
  if (!item || !PROFILE_FIELDS[item.kind]?.includes(field)) {
    return { ok: false, error: LINE_GONE };
  }

  const before = (item.values as Record<string, unknown>)[field];
  // A list is kept as its parts, so compare and save it as it will read back.
  const words = tidyWording(item, text);
  const own = state.application.rewordings.find(
    (rewording) => rewording.itemId === itemId && rewording.field === field
  );
  try {
    refuseSent(state.application);
    checkSeen(line, String(before ?? ""), [inProfile(line)]);
    if (own) checkSeen(line, own.text, [inApplication(applicationId, line)]);
  } catch (error) {
    return failure(ctx, error);
  }
  if (typeof before !== "string" || !sameText(before, words)) {
    updateProfile(
      ctx,
      (profile) => {
        writeProfileText(profile, itemId, field, words);
        return profile;
      },
      `Reworded ${quote(typeof before === "string" ? before : text)} from tailoring`
    );
  }
  // The profile has these words now, so the application's own wording of the line goes.
  const dropped = editApplication(ctx, applicationId, {
    type: "reword",
    itemId,
    field,
    text: words,
    seen,
  });
  if (!dropped.ok) return dropped;
  return { ok: true, value: undefined };
};
