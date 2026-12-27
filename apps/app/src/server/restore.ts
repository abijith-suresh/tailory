// Restoring from an export. The whole file is checked before anything is touched, by the rules the
// app has for its own data: each document must come through core's normalizers unchanged.

import { normalizeApplication, normalizeResume, type ResumeSchema } from "@tailory/core";
import { z } from "zod";

import { sameJson } from "../lib/edits";
import { type ExportSummary, MAX_EXPORT_BYTES, type RestoreReply, TOO_LARGE } from "../lib/restore";
import {
  applicationTree,
  type ChangeTarget,
  DataError,
  type DataExport,
  EXPORT_FORMAT,
  EXPORT_VERSION,
  emptyProfile,
  KEPT,
  restoreEverything,
  toApplication,
} from "./data";
import { countItems } from "./profile-edit";
import { countWaiting } from "./review";
import { getDb } from "./state";

const NOT_AN_EXPORT = "That isn’t a Tailory export.";
const DAMAGED = "This export is damaged and can’t be restored.";
const NEWER = "This export is from a newer Tailory, so update Tailory to restore it.";
const EARLIER = "This export is from an earlier Tailory and can’t be restored.";

const refused = (message: string) => new DataError("invalid", message);

/** How an export starts, so one that was cut short or garbled can be called damaged. */
const LIKE_AN_EXPORT = new RegExp(`^\\s*\\{\\s*"format"\\s*:\\s*"${EXPORT_FORMAT}"`);

/** An export nests about ten deep. Far deeper JSON would overflow whatever walks it. */
const MAX_DEPTH = 32;

const nestsTooDeep = (text: string) => {
  let depth = 0;
  let quoted = false;
  for (let index = 0; index < text.length; index++) {
    const character = text[index];
    if (quoted) {
      if (character === "\\") index++;
      else if (character === '"') quoted = false;
    } else if (character === '"') quoted = true;
    else if (character === "{" || character === "[") {
      if (++depth > MAX_DEPTH) return true;
    } else if (character === "}" || character === "]") depth--;
  }
  return false;
};

const readJson = (bytes: Uint8Array): unknown => {
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    if (!nestsTooDeep(text)) return JSON.parse(text);
  } catch {
    // Not UTF-8, or not JSON.
  }
  const start = new TextDecoder().decode(bytes.subarray(0, 200));
  throw refused(LIKE_AN_EXPORT.test(start) ? DAMAGED : NOT_AN_EXPORT);
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const record = z.custom<Record<string, unknown>>(isRecord);
const id = z.string().regex(/^[\w-]{1,64}$/);
const time = z.iso.datetime();
const path = z.array(z.string());

const pending = z
  .strictObject({
    accepted: record,
    made: z.array(z.strictObject({ path, client: z.string().nullable(), at: time })),
    own: z.array(path),
  })
  .nullable();

const target = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("profile") }),
  z.strictObject({ kind: z.literal("application"), id }),
]);

const exportShape = z.strictObject({
  format: z.literal(EXPORT_FORMAT),
  version: z.literal(EXPORT_VERSION),
  exportedAt: time,
  profile: z.strictObject({ resume: record, updatedAt: time.nullable(), pending }),
  applications: z.array(z.looseObject({ id, updatedAt: time, pending })),
  changes: z
    .array(
      z.strictObject({
        id,
        target,
        actor: z.discriminatedUnion("kind", [
          z.strictObject({ kind: z.literal("user") }),
          z.strictObject({ kind: z.literal("agent"), client: z.string().nullable() }),
        ]),
        summary: z.string(),
        createdAt: time,
        before: z.strictObject({ current: record, pending }).nullable(),
      })
    )
    .max(KEPT),
});

/** An application as a document, in the shape `applicationTree` gives it. */
const treeShape = z.looseObject({ standing: record, excluded: record, rewordings: record });

const check = <T>(shape: z.ZodType<T>, value: unknown): T => {
  const result = shape.safeParse(value);
  if (!result.success) throw refused(DAMAGED);
  return result.data;
};

/** Without what holds nothing, which an earlier write may have left out or put in. */
const filled = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(filled);
  if (!isRecord(value)) return value;
  return Object.fromEntries(
    Object.entries(value)
      .map(([key, part]) => [key, filled(part)] as const)
      .filter(([, part]) => {
        if (part === null || part === undefined || part === "") return false;
        return typeof part !== "object" || Object.keys(part).length > 0;
      })
  );
};

/** `normalized`, which is what gets stored, when making it changed nothing that `value` holds. */
const unchanged = <T>(value: unknown, normalized: T): T => {
  if (!sameJson(filled(value), filled(normalized))) throw refused(DAMAGED);
  return normalized;
};

const resumeOf = (value: unknown) => unchanged(value, normalizeResume(value as ResumeSchema));

/** A document in a logged change or a review. `accepted` has no id when an agent added it. */
const documentOf = (of: z.infer<typeof target>, value: unknown, accepted: boolean) => {
  if (of.kind === "profile") return { ...resumeOf(value) };
  const tree = check(treeShape, value);
  if (tree.id !== of.id && !(accepted && tree.id === undefined)) throw refused(DAMAGED);
  const normalized = applicationTree(toApplication(tree, emptyProfile()));
  if (tree.id === undefined) delete normalized.id;
  return unchanged(tree, normalized);
};

const pendingOf = (of: ChangeTarget, value: z.infer<typeof pending>) =>
  value && { ...value, accepted: documentOf(of, value.accepted, true) };

const distinct = (items: readonly { id: string }[]) => {
  if (new Set(items.map((item) => item.id)).size !== items.length) throw refused(DAMAGED);
};

/** The export in a file, as it is to be stored. Throws DataError with why it can't be restored. */
export const parseExport = (bytes: Uint8Array): DataExport => {
  const json = readJson(bytes);
  if (!isRecord(json) || json.format !== EXPORT_FORMAT) throw refused(NOT_AN_EXPORT);
  if (typeof json.version === "number" && json.version !== EXPORT_VERSION) {
    throw refused(json.version > EXPORT_VERSION ? NEWER : EARLIER);
  }
  const { profile, applications, changes, ...header } = check(exportShape, json);

  const resume = resumeOf(profile.resume);
  // Without a time there is no profile, so there is nothing it could hold.
  if (
    !profile.updatedAt &&
    (profile.pending || !sameJson(filled(resume), filled(emptyProfile())))
  ) {
    throw refused(DAMAGED);
  }
  distinct(applications);
  distinct(changes);

  return {
    ...header,
    profile: {
      resume,
      updatedAt: profile.updatedAt,
      pending: pendingOf({ kind: "profile" }, profile.pending),
    },
    applications: applications.map(({ updatedAt, pending, ...application }) => ({
      ...unchanged(application, normalizeApplication(application, emptyProfile())),
      updatedAt,
      pending: pendingOf({ kind: "application", id: application.id }, pending),
    })),
    changes: changes.map(({ before, ...change }) => ({
      ...change,
      before: before && {
        current: documentOf(change.target, before.current, false),
        pending: pendingOf(change.target, before.pending),
      },
    })),
  };
};

export const summarizeExport = (data: DataExport): ExportSummary => ({
  name: data.profile.resume.basics.name,
  entries: countItems(data.profile.resume).entries,
  applications: data.applications.length,
  waiting: countWaiting(data),
  exportedAt: data.exportedAt,
});

const answer = (status: number, reply: RestoreReply) =>
  new Response(JSON.stringify(reply), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });

/** The request's body, or null once it is over the limit, leaving the rest unread. */
const readBody = async (request: Request) => {
  if (Number(request.headers.get("content-length")) > MAX_EXPORT_BYTES) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of request.body ?? []) {
    size += chunk.byteLength;
    if (size > MAX_EXPORT_BYTES) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
};

/**
 * Serves POST /restore, with the file as the body: restores it, or with `?preview` only says what
 * it holds.
 */
export const handleRestore = async (request: Request): Promise<Response> => {
  // A page on another site can't send this type without asking first, and nothing here allows it.
  if (request.method !== "POST" || request.headers.get("content-type") !== "application/json") {
    return answer(405, { ok: false, error: "Restore from Settings › Data." });
  }
  const body = await readBody(request);
  if (!body) return answer(413, { ok: false, error: TOO_LARGE });
  try {
    const data = parseExport(body);
    if (new URL(request.url).searchParams.has("preview")) {
      return answer(200, { ok: true, summary: summarizeExport(data) });
    }
    restoreEverything(getDb(), data);
    return answer(200, { ok: true });
  } catch (error) {
    // A refused file is an answer, not a failed request.
    if (error instanceof DataError) return answer(200, { ok: false, error: error.message });
    throw error;
  }
};
