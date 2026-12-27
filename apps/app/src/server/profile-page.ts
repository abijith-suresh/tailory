import { profileSectionOrder, type ResumeSchema } from "@tailory/core";

import { type Edit, merge, type Path, sameJson, type Tree } from "../lib/edits";
import { listWords } from "../lib/review";
import {
  type DataContext,
  DataError,
  getProfile,
  listChanges,
  replaceProfile,
  updateProfile,
} from "./data";
import { SECTION_NAMES } from "./resume-words";
import { describeProfileEdit as describeEdit, type ReviewItem, reviewProfile } from "./review";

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
  review: ReviewItem[];
};

/** Something the page and someone else changed differently, as text. Null for a side without it. */
export type Clash = { path: Path; name: string; yours: string | null; theirs: string | null };

/** What a save came to. `merged` when someone else's changes to other parts are in the result too. */
export type SaveResult =
  | ({ ok: true; merged: boolean } & ProfileState)
  | { ok: false; reason: "invalid"; message: string }
  | { ok: false; reason: "conflict"; who: string; clashes: Clash[]; latest: ProfileState };

/** An import's result, and the change to undo. Null when the profile was the same already. */
export type ImportResult =
  | { ok: false; message: string }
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
export const loadProfile = (ctx: DataContext): ProfileState => ({
  ...getProfile(ctx),
  review: reviewProfile(ctx),
});

/** Carries what clashed out of the write, which is then not made. */
class Clashed extends Error {
  readonly clashes: Clash[];
  constructor(clashes: Clash[]) {
    super("The same part of the profile was changed twice");
    this.clashes = clashes;
  }
}

const describeClash = ({ path, before, after }: Edit, profile: ResumeSchema): Clash => {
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
    const before = toResumeInput(base) as unknown as Tree;
    const mine = toResumeInput(next) as unknown as Tree;
    updateProfile(
      ctx,
      (current) => {
        const result = merge(before, mine, current as unknown as Tree);
        const resume = result.merged as unknown as ResumeSchema;
        if (result.clashes.length > 0) {
          throw new Clashed(result.clashes.map((edit) => describeClash(edit, resume)));
        }
        merged = !sameJson(before, current);
        return resume;
      },
      describeProfileEdit
    );
    return { ok: true, merged, ...loadProfile(ctx) };
  } catch (error) {
    if (error instanceof Clashed) {
      const [latest] = listChanges(ctx, { kind: "profile" }, { limit: 1 });
      return {
        ok: false,
        reason: "conflict",
        who: latest?.actor.kind === "agent" ? (latest.actor.client ?? "Your agent") : "Another tab",
        clashes: error.clashes,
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

/** Replaces the whole profile with an imported resume, as one change that can be undone. */
export const importProfile = (
  ctx: DataContext,
  resume: unknown,
  fileName: string
): ImportResult => {
  try {
    const { changed } = replaceProfile(
      ctx,
      toResumeInput(resume),
      `Imported ${fileLabel(fileName)}`
    );
    const [latest] = listChanges(ctx, { kind: "profile" }, { limit: 1 });
    return { ok: true, changeId: changed ? (latest?.id ?? null) : null, ...loadProfile(ctx) };
  } catch (error) {
    if (error instanceof DataError && error.code === "invalid") {
      return { ok: false, message: error.message };
    }
    throw error;
  }
};
