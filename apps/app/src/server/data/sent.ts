import {
  EMPTY_RESUME,
  keepResume,
  normalizeApplication,
  type PrintedResume,
  type ResumeSchema,
} from "@tailory/core";

import type { Tree } from "../../lib/edits";
import type { Db } from "../db";
import type { DataExport } from "./everything";
import type { Version } from "./store";

// An application past drafting has a resume of its own (`sent`). Data saved before that was so has
// none for them: what they print is kept as Tailory first reads it. ../db.ts runs this in plain
// Node for its tests, so it imports nothing of the app's but types.

/** The fields of an application's document; see `applicationTree` in ./store. */
export const fieldsOf = ({ standing, excluded, rewordings, ...rest }: Tree): Tree => {
  const present = (group: unknown) =>
    Object.entries((group ?? {}) as Tree).filter(([, value]) => value !== undefined);
  return {
    ...rest,
    ...(standing as Tree),
    excluded: present(excluded).map(([id]) => id),
    rewordings: present(rewordings).map(([, rewording]) => rewording),
  };
};

type Contents = {
  applications: readonly { id: string; pending: Version["pending"] }[];
  changes: readonly Pick<DataExport["changes"][number], "target" | "before">[];
};

/**
 * `data` with a resume kept for each application past drafting that has none, and in what waits
 * and the log, so that an Undo brings back the same one. They are cut from `profile`.
 */
const keepIn = <Data extends Contents>(data: Data, profile: ResumeSchema): Data => {
  const sentAs = (fields: unknown) => {
    const application = normalizeApplication(fields, profile);
    return application.status === "drafting" ? null : keepResume(profile, application);
  };
  const kept = new Map<string, PrintedResume | null>(
    data.applications.map((application) => [application.id, sentAs(application)])
  );
  const documentOf = (id: string, tree: Tree): Tree => {
    const own = sentAs(fieldsOf(tree));
    if (!own) return tree;
    const standing = tree.standing as Tree;
    return { ...tree, standing: { ...standing, sent: standing.sent ?? kept.get(id) ?? own } };
  };
  const pendingOf = (id: string, pending: Version["pending"]) =>
    pending && { ...pending, accepted: documentOf(id, pending.accepted) };
  return {
    ...data,
    applications: data.applications.map((application) => ({
      ...application,
      sent: kept.get(application.id),
      pending: pendingOf(application.id, application.pending),
    })),
    changes: data.changes.map((change) => {
      const { target, before } = change;
      if (target.kind === "profile" || !before) return change;
      const { current, pending } = before;
      return {
        ...change,
        before: {
          current: documentOf(target.id, current),
          pending: pendingOf(target.id, pending),
        },
      };
    }),
  };
};

/** An export with a resume kept for each application past drafting, whichever Tailory wrote it. */
export const keepSentIn = (data: DataExport): DataExport => keepIn(data, data.profile.resume);

/** The same for the database, as a step of its schema: by its columns, not the data layer. */
export const keepSentResumes = (db: Db) => {
  const profile = db.prepare("SELECT resume FROM profile").get() as { resume: string } | undefined;
  const parse = (json: unknown) => json && JSON.parse(json as string);
  const { applications, changes } = keepIn(
    {
      applications: db
        .prepare("SELECT id, status, data, pending FROM application")
        .all()
        .map(({ id, status, data, pending }) => ({
          ...parse(data),
          id,
          status,
          pending: parse(pending),
        })),
      changes: db
        .prepare("SELECT seq, targetId, before FROM change WHERE targetKind = 'application'")
        .all()
        .map(({ seq, targetId, before }) => ({
          seq,
          target: { kind: "application" as const, id: targetId as string },
          before: parse(before),
        })),
    },
    profile ? JSON.parse(profile.resume) : EMPTY_RESUME
  );
  const write = db.prepare("UPDATE application SET data = ?, pending = ? WHERE id = ?");
  for (const { id, status: _, pending, ...data } of applications) {
    write.run(JSON.stringify(data), pending && JSON.stringify(pending), id);
  }
  const log = db.prepare("UPDATE change SET before = ? WHERE seq = ?");
  for (const { seq, before } of changes) log.run(before && JSON.stringify(before), seq);
};
