// What the Tailor page reads and writes, for one user, on top of the data layer. The "use server"
// functions in tailor-functions.ts check who is calling and hand these a context that acts as
// that user, so this runs in tests without a request. Edits to the application itself go through
// changeApplication (pages.ts), as on the Application page.

import {
  type Application,
  BASICS_ITEM_ID,
  ENTRY_SECTIONS,
  type FitTrailStep,
  indexProfileItems,
  normalizeApplication,
  RESUME_SECTION_KEYS,
  type ResumeSchema,
  sameText,
} from "@tailory/core";
import { z } from "zod";

import {
  type ApplicationRecord,
  type DataContext,
  DataError,
  getApplication,
  getProfile,
  updateProfile,
} from "./data";
import { editApplication, type WriteResult } from "./pages";
import { applicationFitTrail, printApplicationPreview, type TailoredPreview } from "./render";

type ReadContext = Pick<DataContext, "db" | "userId">;

/** Everything the Tailor page starts from. */
export type TailorState = {
  application: ApplicationRecord;
  /** The profile the application takes its entries and wording from. */
  profile: ResumeSchema;
};

/** The application and the profile, or null when the user has no application `id`. */
export const loadTailor = async (ctx: ReadContext, id: string): Promise<TailorState | null> => {
  let application: ApplicationRecord;
  try {
    application = await getApplication(ctx, id);
  } catch (error) {
    if (error instanceof DataError) return null;
    throw error;
  }
  const { resume } = await getProfile(ctx);
  return { application, profile: resume };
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
  const state = await loadTailor(ctx, id);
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
  basics: ["label", "summary"],
};

const quote = (value: string) => {
  const flat = value.replace(/\s+/g, " ").trim();
  return `“${flat.length > 48 ? `${flat.slice(0, 47)}…` : flat}”`;
};

/**
 * "Save to profile too": puts new wording of a line (a bullet, the headline or the summary) in
 * the profile, logged as the user's change to the profile, and drops this application's own
 * wording of it, which the profile now has. Other applications keep theirs, now stale.
 */
export const rewordInProfile = async (
  ctx: DataContext,
  applicationId: string,
  input: unknown
): Promise<WriteResult> => {
  const parsed = z
    .object({ itemId: z.string().max(200), field: z.string().max(40), text: z.string().max(2_000) })
    .safeParse(input);
  if (!parsed.success) return { ok: false, error: "That change isn't valid." };
  const { itemId, field } = parsed.data;
  const text = parsed.data.text.trim();
  if (!text) return { ok: false, error: "A line can't be empty in the profile." };

  const state = await loadTailor(ctx, applicationId);
  if (!state) return { ok: false, error: "This application no longer exists." };
  const item = indexProfileItems(state.profile).get(itemId);
  if (!item || !PROFILE_FIELDS[item.kind]?.includes(field)) {
    return { ok: false, error: "That line isn't in your profile any more." };
  }

  const before = (item.values as Record<string, unknown>)[field];
  if (typeof before !== "string" || !sameText(before, text)) {
    await updateProfile(
      ctx,
      (profile) => {
        if (itemId === BASICS_ITEM_ID) {
          profile.basics[field as "label" | "summary"] = text;
          return profile;
        }
        for (const section of ENTRY_SECTIONS) {
          for (const entry of (profile[section] ?? []) as {
            highlights?: { id: string; text: string }[];
          }[]) {
            const line = entry.highlights?.find((highlight) => highlight.id === itemId);
            if (line) line.text = text;
          }
        }
        return profile;
      },
      `Reworded ${quote(typeof before === "string" ? before : text)} from tailoring`
    );
  }
  // The profile has these words now, so the application's own wording of the line goes.
  const dropped = await editApplication(ctx, applicationId, {
    type: "reword",
    itemId,
    field,
    text,
  });
  if (!dropped.ok) return dropped;
  return { ok: true, value: undefined };
};
