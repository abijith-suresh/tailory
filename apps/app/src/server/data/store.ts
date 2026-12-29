import {
  type Application,
  type ApplicationDetails,
  DEFAULT_TEMPLATE_ID,
  EMPTY_RESUME,
  normalizeApplication,
  normalizeResume,
  type ResumeSchema,
} from "@tailory/core";

import { carry, diff, overlaps, type Path, sameJson, type Tree } from "../../lib/edits";
import type { Db } from "../db";
import { type DataContext, DataError } from "./context";
import { type ChangeTarget, recordChange } from "./log";
import { fieldsOf } from "./sent";

// The profile and the applications as rows, and the one way to write them. Beside each document
// is the version the person last accepted, while an agent has changed it since. The difference
// between the two is what waits for the person: keeping an agent's edit carries it into the
// accepted version, undoing it carries the accepted value back into the document.

/** An application as stored, with when it last changed. */
export type ApplicationRecord = Application & { updatedAt: string };

/** The profile. `updatedAt` is null while there is none. */
export type ProfileRecord = { resume: ResumeSchema; updatedAt: string | null };

/** What the board filters and sorts on are columns; the rest of the application is `data`. */
type ApplicationRow = {
  id: string;
  company: string;
  role: string;
  status: Application["status"];
  archived: number;
  createdAt: string;
  updatedAt: string;
  data: string;
  pending: string | null;
};

const toRecord = (stored: unknown): ApplicationRecord => {
  const { archived, data, pending: _, ...row } = stored as ApplicationRow;
  // Data from before there was a next step has no field for it.
  return { nextStep: null, ...JSON.parse(data), ...row, archived: archived === 1 };
};

/** Every application, most recently changed first. */
export const readApplications = (db: Db): ApplicationRecord[] =>
  // Writing a row again gives it the highest rowid, which orders writes in the same millisecond.
  db.prepare("SELECT * FROM application ORDER BY updatedAt DESC, rowid DESC").all().map(toRecord);

/** Application `id`, or null. */
export const readApplication = (db: Db, id: string): ApplicationRecord | null => {
  const row = db.prepare("SELECT * FROM application WHERE id = ?").get(id);
  return row ? toRecord(row) : null;
};

export const emptyProfile = (): ResumeSchema => normalizeResume(structuredClone(EMPTY_RESUME));

/** The profile, empty before the first write. */
export const readProfile = (db: Db): ProfileRecord => {
  const row = db.prepare("SELECT resume, updatedAt FROM profile").get() as
    | { resume: string; updatedAt: string }
    | undefined;
  return row
    ? { resume: JSON.parse(row.resume), updatedAt: row.updatedAt }
    : { resume: emptyProfile(), updatedAt: null };
};

/** The status and what moves with it, the resume it was sent with too, which one edit changes together. */
const STANDING = [
  "status",
  "outcome",
  "offer",
  "statusChangedAt",
  "appliedAt",
  "closedAt",
  "sent",
] as const satisfies readonly (keyof Application)[];

export type Standing = Pick<Application, (typeof STANDING)[number]>;

export const isClosed = (tree: Tree) =>
  (tree.standing as Standing | undefined)?.status === "closed";

/**
 * `tree` as an application can be: closed, without a next step. Carrying one of the two from another
 * version can leave both.
 */
export const withoutStrayStep = (tree: Tree): Tree =>
  isClosed(tree) && tree.nextStep ? { ...tree, nextStep: null } : tree;

/** An application as a document whose edits can be told apart: each cut and wording by its key. */
export const applicationTree = (application: Application): Tree => {
  const { excluded, rewordings, ...rest } = application;
  const fields = Object.entries(rest).filter(([key]) => !STANDING.includes(key as never));
  return {
    ...Object.fromEntries(fields),
    standing: Object.fromEntries(STANDING.map((key) => [key, application[key]])),
    excluded: Object.fromEntries(excluded.map((id) => [id, true])),
    rewordings: Object.fromEntries(
      rewordings.map((rewording) => [`${rewording.itemId}/${rewording.field}`, rewording])
    ),
  };
};

export const toApplication = (tree: Tree, profile: ResumeSchema): Application =>
  normalizeApplication(fieldsOf(tree), profile);

export const profileTree = (resume: ResumeSchema): Tree => ({ ...resume });

/** Which agent last wrote something that waits. */
export type Made = { path: Path; client: string | null; at: string };

/** What the person hasn't answered in a document that an agent changed. */
export type Pending = {
  /** The document as the person last accepted it. What waits is how the current one differs. */
  accepted: Tree;
  made: Made[];
  /** Where the person has written over an agent's edit, so an Undo can say that it stays. */
  own: Path[];
};

/** A document, and what waits in it. */
export type Version = { current: Tree; pending: Pending | null };

/** What `target` is now. Null for an application that isn't there; the profile always is. */
export const readVersion = (db: Db, target: ChangeTarget): Version | null => {
  const profile = target.kind === "profile";
  const row = (
    profile
      ? db.prepare("SELECT pending FROM profile").get()
      : db.prepare("SELECT * FROM application WHERE id = ?").get(target.id)
  ) as { pending: string | null } | undefined;
  if (!row && !profile) return null;
  return {
    current: profile ? profileTree(readProfile(db).resume) : applicationTree(record(row)),
    pending: row?.pending ? JSON.parse(row.pending) : null,
  };
};

/** An application row without the time, which isn't part of the application. */
const record = (row: unknown): Application => {
  const { updatedAt: _, ...application } = toRecord(row);
  return application;
};

/** The applications an agent has changed since the person last looked them over. */
export const readPending = (db: Db): string[] =>
  db
    .prepare("SELECT id FROM application WHERE pending IS NOT NULL")
    .all()
    .map((row) => (row as { id: string }).id);

/** The profile's row as given. */
export const putProfile = (
  db: Db,
  resume: ResumeSchema,
  updatedAt: string,
  pending: Pending | null
) => {
  db.prepare(
    "INSERT OR REPLACE INTO profile (id, updatedAt, resume, pending) VALUES (1, ?, ?, ?)"
  ).run(updatedAt, JSON.stringify(resume), pending && JSON.stringify(pending));
};

/** An application's row as given. */
export const putApplication = (
  db: Db,
  { id, company, role, status, archived, createdAt, ...data }: Application,
  updatedAt: string,
  pending: Pending | null
) => {
  db.prepare(
    `INSERT OR REPLACE INTO application
       (id, company, role, status, archived, createdAt, updatedAt, data, pending)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    company,
    role,
    status,
    archived ? 1 : 0,
    createdAt,
    updatedAt,
    JSON.stringify(data),
    pending && JSON.stringify(pending)
  );
};

const store = (db: Db, target: ChangeTarget, version: Version | null, now: string) => {
  const pending = version?.pending ?? null;
  if (target.kind === "profile") {
    const resume = version?.current ?? null;
    // An empty profile is no profile, unless its emptying waits for review.
    if (!pending && sameJson(resume, emptyProfile())) {
      db.exec("DELETE FROM profile");
      return;
    }
    putProfile(db, resume as unknown as ResumeSchema, now, pending);
    return;
  }
  if (!version) {
    db.prepare("DELETE FROM application WHERE id = ?").run(target.id);
    return;
  }
  putApplication(db, toApplication(version.current, readProfile(db).resume), now, pending);
};

/** Stores what only a review changed, so the document keeps its time. */
const storePending = (db: Db, target: ChangeTarget, pending: Pending | null) => {
  const json = pending && JSON.stringify(pending);
  if (target.kind === "profile") db.prepare("UPDATE profile SET pending = ?").run(json);
  else db.prepare("UPDATE application SET pending = ? WHERE id = ?").run(json, target.id);
};

/** `pending` without what the person has answered. Null when that is everything. */
const settle = (target: ChangeTarget, pending: Pending | null, current: Tree): Pending | null => {
  if (!pending) return null;
  const { made, own } = pending;
  // An entry or a line the profile drops for being empty isn't accepted either.
  const accepted =
    target.kind === "profile"
      ? normalizeProfile(pending.accepted)
      : withoutStrayStep(pending.accepted);
  const waiting = diff(accepted, current).map((edit) => edit.path);
  if (waiting.length === 0) return null;
  const waits = (path: Path) => waiting.some((other) => overlaps(other, path));
  return {
    accepted,
    made: made.filter(({ path }) => waits(path)),
    own: own.filter((path) => !waits(path)),
  };
};

/** What an application prints by, apart from the profile. */
const TAILORING = [
  "excluded",
  "rewordings",
  "sectionOrder",
  "templateId",
  "pageTarget",
  "autoFit",
] as const satisfies readonly (keyof Application)[];

/** Refuses an application whose resume was sent, for a write that would change that resume. */
export const refuseSent = ({ sent }: Pick<Application, "sent">) => {
  if (sent) {
    throw new DataError(
      "sent",
      "This resume was sent, so it stays as it is. Move it back to Drafting to change it"
    );
  }
};

/**
 * While the resume an application was sent with stays, so does its tailoring, whoever writes: it
 * would change nothing that prints. Undoing a move can bring back both.
 */
const checkSent = (before: Tree, after: Tree) => {
  const { sent } = before.standing as Standing;
  if (!sameJson(sent, (after.standing as Standing).sent)) return;
  if (TAILORING.some((key) => !sameJson(before[key], after[key]))) refuseSent({ sent });
};

/**
 * Stores `after` as what `target` is, null to remove it, and logs the change, whose id it returns.
 * Runs inside the caller's transaction.
 */
export const writeVersion = (
  ctx: DataContext,
  target: ChangeTarget,
  before: Version | null,
  after: Version | null,
  summary: string,
  now = new Date().toISOString()
): string => {
  if (after) {
    const current = normalize(ctx.db, target, after.current);
    if (target.kind === "application" && before) checkSent(before.current, current);
    const pending = settle(target, after.pending, current);
    if (before && sameJson(before.current, current)) storePending(ctx.db, target, pending);
    else store(ctx.db, target, { current, pending }, now);
  } else {
    store(ctx.db, target, null, now);
  }
  return recordChange(ctx, target, summary, before, now);
};

const normalizeProfile = (tree: Tree): Tree =>
  profileTree(normalizeResume(tree as unknown as ResumeSchema));

const normalize = (db: Db, target: ChangeTarget, tree: Tree): Tree =>
  target.kind === "profile"
    ? normalizeProfile(tree)
    : applicationTree(toApplication(tree, readProfile(db).resume));

/** An application's own id is an edit like any other: accepting it accepts the application. */
export const EXISTS = ["id"] as const;

/**
 * What an application an agent adds starts with that the agent chose, as if it hadn't. The company
 * and role aren't among them: an application is for a job, so whoever works on it accepts those.
 */
const UNCHOSEN: Record<
  keyof Omit<ApplicationDetails, "company" | "role" | "sectionOrder">,
  string | null
> = {
  postingUrl: null,
  jobDescription: null,
  templateId: DEFAULT_TEMPLATE_ID,
  pageTarget: null,
};

/**
 * An application an agent added waits as one edit. Once the person works on it, it is theirs, and
 * what the agent chose for it waits on its own.
 */
const adopt = ({ accepted, made, own }: Pending, current: Tree): Pending => {
  const added = made.find(({ path }) => sameJson(path, EXISTS));
  if (!added) return { accepted, made, own };
  return {
    accepted: { ...accepted, ...UNCHOSEN, id: current.id },
    made: [...Object.keys(UNCHOSEN).map((key) => ({ ...added, path: [key] })), ...made],
    own,
  };
};

export const distinct = (paths: readonly Path[]): Path[] => [
  ...new Map(paths.map((path) => [JSON.stringify(path), path])).values(),
];

/** `made`, with the latest of any two by the same agent in the same place. */
export const latestMade = (made: readonly Made[]) => [
  ...new Map(made.map((one) => [JSON.stringify([one.path, one.client]), one])).values(),
];

/**
 * What still waits after an import. The file says everything but the section order, which stays as
 * it was, so an agent's order waits on.
 */
const leftInPlace = ({ accepted, made }: Pending, next: Tree): Pending => ({
  accepted: { ...next, sectionOrder: accepted.sectionOrder },
  made,
  own: [],
});

/** What waits once the caller has made `next` of `before`. */
const pendingAfter = (
  { actor }: DataContext,
  before: Version | null,
  next: Tree,
  whole: boolean,
  at: string
): Pending | null => {
  const paths = diff(before?.current ?? {}, next).map((edit) => edit.path);
  if (actor.kind === "agent") {
    const { accepted, made, own } = before?.pending ?? {
      accepted: before ? before.current : { ...next, id: undefined },
      made: [],
      own: [],
    };
    const mine = paths.map((path) => ({ path, client: actor.client, at }));
    return { accepted, made: latestMade([...made, ...mine]), own };
  }
  if (!before?.pending) return null;
  if (whole) return leftInPlace(before.pending, next);
  // The person accepts what they write by writing it, and nothing else.
  const { accepted, made, own } = adopt(before.pending, before.current);
  const over = paths.filter((path) => made.some((one) => overlaps(one.path, path)));
  return { accepted: carry(paths, next, accepted), made, own: distinct([...own, ...over]) };
};

/** Saves `next` as `target`, as a write by the caller. `whole` when they chose all of it, as in an import. */
export const save = (
  ctx: DataContext,
  target: ChangeTarget,
  before: Version | null,
  next: Tree,
  summary: string,
  whole = false
): string => {
  const now = new Date().toISOString();
  const pending = pendingAfter(ctx, before, next, whole, now);
  return writeVersion(ctx, target, before, { current: next, pending }, summary, now);
};
