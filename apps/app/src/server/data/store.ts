import {
  type Application,
  EMPTY_RESUME,
  normalizeApplication,
  normalizeResume,
  type ResumeSchema,
} from "@tailory/core";

import type { Db } from "../db";
import { type Actor, type DataContext, sameJson } from "./context";
import { carry, diff, type Tree } from "./edits";
import { type ChangeRow, type ChangeTarget, recordChange } from "./log";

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
  accepted: string | null;
};

const toRecord = (stored: unknown): ApplicationRecord => {
  const { archived, data, accepted: _, ...row } = stored as ApplicationRow;
  return { ...JSON.parse(data), ...row, archived: archived === 1 };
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

const emptyProfile = (): ResumeSchema => normalizeResume(structuredClone(EMPTY_RESUME));

/** The profile, empty before the first write. */
export const readProfile = (db: Db): ProfileRecord => {
  const row = db.prepare("SELECT resume, updatedAt FROM profile").get() as
    | { resume: string; updatedAt: string }
    | undefined;
  return row
    ? { resume: JSON.parse(row.resume), updatedAt: row.updatedAt }
    : { resume: emptyProfile(), updatedAt: null };
};

/** The status and what moves with it, which one edit changes together. */
const STANDING = [
  "status",
  "outcome",
  "offer",
  "statusChangedAt",
  "appliedAt",
  "closedAt",
] as const satisfies readonly (keyof Application)[];

export type Standing = Pick<Application, (typeof STANDING)[number]>;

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

const toApplication = (tree: Tree, profile: ResumeSchema): Application => {
  const { standing, excluded, rewordings, ...rest } = tree;
  const present = (group: unknown) =>
    Object.entries(group as Tree).filter(([, value]) => value !== undefined);
  return normalizeApplication(
    {
      ...rest,
      ...(standing as Standing),
      excluded: present(excluded).map(([id]) => id),
      rewordings: present(rewordings).map(([, rewording]) => rewording),
    },
    profile
  );
};

export const profileTree = (resume: ResumeSchema): Tree => ({ ...resume });

/** A document, and what the person accepted of it: null when that is all of it. */
export type Version = { current: Tree; accepted: Tree | null };

/** What `target` is now. Null for an application that isn't there; the profile always is. */
export const readVersion = (db: Db, target: ChangeTarget): Version | null => {
  const profile = target.kind === "profile";
  const row = (
    profile
      ? db.prepare("SELECT accepted FROM profile").get()
      : db.prepare("SELECT * FROM application WHERE id = ?").get(target.id)
  ) as { accepted: string | null } | undefined;
  if (!row && !profile) return null;
  return {
    current: profile ? profileTree(readProfile(db).resume) : applicationTree(record(row)),
    accepted: row?.accepted ? JSON.parse(row.accepted) : null,
  };
};

/** An application row without the time, which isn't part of the application. */
const record = (row: unknown): Application => {
  const { updatedAt: _, ...application } = toRecord(row);
  return application;
};

/** The applications an agent has changed since the person last looked them over. */
export const readUnaccepted = (db: Db): string[] =>
  db
    .prepare("SELECT id FROM application WHERE accepted IS NOT NULL")
    .all()
    .map((row) => (row as { id: string }).id);

const store = (db: Db, target: ChangeTarget, version: Version | null, now: string) => {
  const accepted = version?.accepted ? JSON.stringify(version.accepted) : null;
  if (target.kind === "profile") {
    const resume = version?.current ?? null;
    // An empty profile is no profile, unless its emptying waits for review.
    if (!accepted && sameJson(resume, emptyProfile())) {
      db.exec("DELETE FROM profile");
      return;
    }
    db.prepare(
      "INSERT OR REPLACE INTO profile (id, updatedAt, resume, accepted) VALUES (1, ?, ?, ?)"
    ).run(now, JSON.stringify(resume), accepted);
    return;
  }
  if (!version) {
    db.prepare("DELETE FROM application WHERE id = ?").run(target.id);
    return;
  }
  const { id, company, role, status, archived, createdAt, ...data } = toApplication(
    version.current,
    readProfile(db).resume
  );
  db.prepare(
    `INSERT OR REPLACE INTO application
       (id, company, role, status, archived, createdAt, updatedAt, data, accepted)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    company,
    role,
    status,
    archived ? 1 : 0,
    createdAt,
    now,
    JSON.stringify(data),
    accepted
  );
};

/** Stores what only a review changed, so the document keeps its time. */
const storeAccepted = (db: Db, target: ChangeTarget, accepted: Tree | null) => {
  const json = accepted && JSON.stringify(accepted);
  if (target.kind === "profile") db.prepare("UPDATE profile SET accepted = ?").run(json);
  else db.prepare("UPDATE application SET accepted = ? WHERE id = ?").run(json, target.id);
};

/**
 * Stores `after` as what `target` is, null to remove it, and logs the change. Runs inside the
 * caller's transaction.
 */
export const writeVersion = (
  ctx: DataContext,
  target: ChangeTarget,
  before: Version | null,
  after: Version | null,
  summary: string,
  undoes: string | null = null
): ChangeRow => {
  const now = new Date().toISOString();
  const next: Version | null = after && {
    current: normalize(ctx.db, target, after.current),
    accepted: after.accepted,
  };
  if (next?.accepted && diff(next.accepted, next.current).length === 0) next.accepted = null;
  if (before && next && sameJson(before.current, next.current)) {
    storeAccepted(ctx.db, target, next.accepted);
  } else {
    store(ctx.db, target, next, now);
  }
  return recordChange(ctx, target, { summary, before, after: next, undoes }, now);
};

const normalize = (db: Db, target: ChangeTarget, tree: Tree): Tree =>
  target.kind === "profile"
    ? profileTree(normalizeResume(tree as unknown as ResumeSchema))
    : applicationTree(toApplication(tree, readProfile(db).resume));

/** An application's own id is an edit like any other: accepting it accepts the application. */
export const EXISTS = ["id"] as const;

/** What the person has accepted once `actor` has made `next` of `before`. */
const acceptedAfter = (
  actor: Actor,
  before: Version | null,
  next: Tree,
  whole: boolean
): Tree | null => {
  if (actor.kind === "agent") {
    return before ? (before.accepted ?? before.current) : { ...next, id: undefined };
  }
  if (whole || !before?.accepted) return null;
  // The person accepts their own edits by making them, and an application by working on it.
  const own = diff(before.current, next).map((edit) => edit.path);
  return carry([EXISTS, ...own], next, before.accepted);
};

/** Saves `next` as `target`, as a write by the caller. `whole` when they chose all of it. */
export const save = (
  ctx: DataContext,
  target: ChangeTarget,
  before: Version | null,
  next: Tree,
  summary: string,
  whole = false
): ChangeRow =>
  writeVersion(
    ctx,
    target,
    before,
    { current: next, accepted: acceptedAfter(ctx.actor, before, next, whole) },
    summary
  );
