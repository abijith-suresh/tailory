import {
  normalizeResume,
  profileSectionOrder,
  type ResumeSchema,
  replaceResume,
  withOneWebsite,
} from "@tailory/core";

import { type Edit, merge, type Path, sameJson, type Tree, valueAt } from "../lib/edits";
import { isUnstarted } from "../lib/profile";
import { listWords } from "../lib/review";
import { type Clash, Clashed, type Conflict, conflictOf } from "./conflicts";
import {
  acceptedProfile,
  type DataContext,
  DataError,
  getProfile,
  listChanges,
  updateProfile,
} from "./data";
import { type PlacedInProfile, placeInProfile } from "./profile-spots";
import { SECTION_NAMES } from "./resume-words";
import { describeProfileEdit as describeEdit, reviewProfile } from "./review";

// What the Profile page reads and writes, on top of the data layer. The "use server" functions in
// profile-functions.ts check who is calling and hand these a context that acts as that user.

/** The resume sections the profile editor shows, in the order it shows them. */
export const PROFILE_SECTIONS = [
  "work",
  "education",
  "projects",
  "skills",
  "volunteer",
  "certificates",
  "awards",
  "publications",
  "languages",
  "interests",
  "references",
] as const satisfies readonly (keyof ResumeSchema)[];

export type ProfileSection = (typeof PROFILE_SECTIONS)[number];

/** The largest profile a save or import accepts, as JSON. A long career fits in a few dozen KB. */
export const MAX_PROFILE_BYTES = 1_000_000;

export type ProfileState = {
  resume: ResumeSchema;
  updatedAt: string | null;
  /** What agents changed that waits for the person. */
  review: PlacedInProfile[];
};

/** What both changed, and where. */
export type ProfileClash = Clash & { path: Path };

/** What a save came to. `merged` when someone else's changes to other parts are in the result too. */
export type SaveResult =
  | ({ ok: true; merged: boolean } & ProfileState)
  | { ok: false; reason: "invalid"; message: string }
  | ({ ok: false; reason: "conflict"; latest: ProfileState } & Conflict<ProfileClash>);

/**
 * An import's result, and the change to undo. Null when the profile was the same already. `taken`
 * when it was for an empty profile and this one isn't empty any more.
 */
export type ImportResult =
  | { ok: false; reason: "invalid"; message: string }
  | { ok: false; reason: "taken" }
  | ({ ok: true; changeId: string | null } & ProfileState);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * A resume from the browser, cut down to the fields the model has. Throws DataError("invalid")
 * when it isn't a resume or is too large. The data layer normalizes what is left.
 */
export const toResumeInput = (value: unknown): ResumeSchema => {
  if (!isRecord(value) || !isRecord(value.basics)) {
    throw new DataError("invalid", "That isn't a resume");
  }
  if (JSON.stringify(value).length > MAX_PROFILE_BYTES) {
    throw new DataError("invalid", "The profile is too large to save");
  }
  const resume: Record<string, unknown> = { basics: value.basics };
  for (const key of PROFILE_SECTIONS) {
    if (Array.isArray(value[key])) resume[key] = value[key];
  }
  if (Array.isArray(value.sectionOrder)) resume.sectionOrder = value.sectionOrder;
  return resume as unknown as ResumeSchema;
};

/** A one-line summary of what an edit changed, such as "Edited work and skills". */
export const describeProfileEdit = (before: ResumeSchema, after: ResumeSchema) => {
  const changed = (["basics", ...PROFILE_SECTIONS] as const).filter(
    (key) => !sameJson(before[key], after[key])
  );
  const reordered = !sameJson(profileSectionOrder(before), profileSectionOrder(after));
  if (changed.length === 0) return reordered ? "Changed the section order" : "Edited the profile";
  if (changed.length > 3) return `Edited ${changed.length} sections`;
  return `Edited ${listWords(changed.map((key) => SECTION_NAMES[key]))}`;
};

/** The profile, and what waits for the person in it. */
export const loadProfile = (ctx: Pick<DataContext, "db">): ProfileState => {
  const profile = getProfile(ctx);
  return {
    ...profile,
    review: placeInProfile(reviewProfile(ctx), profile.resume, acceptedProfile(ctx)),
  };
};

const describeClash = ({ path, before, after }: Edit, profile: ResumeSchema): ProfileClash => {
  const said = describeEdit({ path, before, after }, profile);
  return {
    path,
    name: said?.name ?? "a part of it",
    yours: said?.after ?? null,
    theirs: said?.before ?? null,
  };
};

/**
 * Saves an edit from the profile page. `base` is the profile the page last had; what changed from
 * it goes on top of the profile as it is now. Where someone else changed the same thing meanwhile,
 * nothing is written, and the result has both versions for the person to choose from.
 */
export const saveProfile = (ctx: DataContext, base: unknown, next: unknown): SaveResult => {
  let merged = false;
  try {
    // As they would be stored: a space typed at the end of a line changes nothing.
    const [before, mine] = [base, next].map(
      (resume) => normalizeResume(toResumeInput(resume)) as unknown as Tree
    ) as [Tree, Tree];
    updateProfile(
      ctx,
      (current) => {
        const result = merge(before, mine, current as unknown as Tree);
        const resume = result.merged as unknown as ResumeSchema;
        if (result.clashes.length > 0) {
          throw new Clashed<ProfileClash>(
            result.clashes.map((edit) => ({
              clash: describeClash(edit, resume),
              sources: [{ target: { kind: "profile" }, read: (all) => valueAt(all, edit.path) }],
            }))
          );
        }
        merged = !sameJson(before, current);
        return resume;
      },
      describeProfileEdit
    );
    return { ok: true, merged, ...loadProfile(ctx) };
  } catch (error) {
    if (error instanceof Clashed) {
      return {
        ok: false,
        reason: "conflict",
        ...conflictOf(ctx, error as Clashed<ProfileClash>),
        latest: loadProfile(ctx),
      };
    }
    if (error instanceof DataError && error.code === "invalid") {
      return { ok: false, reason: "invalid", message: error.message };
    }
    throw error;
  }
};

const fileLabel = (fileName: string) => {
  const name = fileName.replace(/[\r\n\t]+/g, " ").trim();
  return name.length > 80 ? `${name.slice(0, 77)}...` : name || "a file";
};

class Taken extends Error {}

/**
 * Replaces the whole profile with an imported resume, as one change that can be undone. Without
 * `replaces`, the person was told the profile is empty: then it goes only into one that still is.
 */
export const importProfile = (
  ctx: DataContext,
  resume: unknown,
  fileName: string,
  replaces: boolean
): ImportResult => {
  try {
    const imported = toResumeInput(resume);
    const { changed } = updateProfile(
      ctx,
      (current) => {
        if (!replaces && !isUnstarted(loadProfile(ctx))) throw new Taken();
        const basics = withOneWebsite(imported.basics);
        return replaceResume(current, { ...imported, basics });
      },
      `Imported ${fileLabel(fileName)}`,
      true
    );
    const [latest] = listChanges(ctx, { kind: "profile" }, { limit: 1 });
    return { ok: true, changeId: changed ? (latest?.id ?? null) : null, ...loadProfile(ctx) };
  } catch (error) {
    if (error instanceof Taken) return { ok: false, reason: "taken" };
    if (error instanceof DataError && error.code === "invalid") {
      return { ok: false, reason: "invalid", message: error.message };
    }
    throw error;
  }
};
