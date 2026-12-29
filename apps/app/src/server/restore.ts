// Restoring from an export. The whole file is checked before anything is touched, by the rules the
// app has for its own data: each document must come through core's normalizers unchanged. An export
// is written through the same rules, so that Tailory takes back whatever it has stored.

import {
  EMPTY_RESUME,
  normalizeApplication,
  normalizeResume,
  type ResumeSchema,
} from "@tailory/core";
import { z } from "zod";

import { sameJson } from "../lib/edits";
import {
  type ExportSummary,
  MAX_EXPORT_BYTES,
  type RestorePreview,
  type RestoreReply,
  TOO_LARGE,
} from "../lib/restore";
import {
  applicationTree,
  type ChangeTarget,
  DataError,
  type DataExport,
  EXPORT_FORMAT,
  EXPORT_VERSION,
  emptyProfile,
  KEPT,
  keepSentIn,
  planRestore,
  restoreEverything,
  toApplication,
  undoRestore,
} from "./data";
import type { Db } from "./db";
import { countItems } from "./profile-edit";
import { countWaiting } from "./review";
import { getDb } from "./state";

const NOT_AN_EXPORT = "That isn’t a Tailory export";
const DAMAGED = "This export is damaged and can’t be restored";
const NEWER = "This export is from a newer Tailory, so update Tailory to restore it";
const EARLIER = "This export is from an earlier Tailory and can’t be restored";

const refused = (message: string) => new DataError("invalid", message);

/** How an export starts, so one that was cut short or garbled can be called damaged. */
const LIKE_AN_EXPORT = new RegExp(`^\\s*\\{\\s*"format"\\s*:\\s*"${EXPORT_FORMAT}"`);

/**
 * An export nests under fifteen deep. This runs before parsing, because a file of nothing but brackets
 * takes more memory than Node has, and that ends the server.
 */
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
  // In version 2, applications past drafting didn't have the resume they were sent with. In version
  // 3, applications had no next step.
  version: z.literal([2, 3, EXPORT_VERSION]),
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

/** What to make of a document, given how Tailory's rules would store it. */
type As = <T>(value: unknown, stored: T) => T;

/** For a file: `stored`, when making it changed nothing that the file holds. */
const unchanged: As = (value, stored) => {
  if (!sameJson(filled(value), filled(stored))) throw refused(DAMAGED);
  return stored;
};

/** For an export: `stored`, whatever an earlier build's rules left there. */
const asStored: As = (_, stored) => stored;

const RESUME_FIELDS = new Set([...Object.keys(EMPTY_RESUME), "sectionOrder"]);

/** The normalizer leaves unknown fields in place, and a profile has none. */
const resumeOf = (value: unknown, as: As) => {
  const fields = Object.entries(normalizeResume(value as ResumeSchema));
  const known = Object.fromEntries(fields.filter(([key]) => RESUME_FIELDS.has(key)));
  return as(value, known as unknown as ResumeSchema);
};

/** A document in a logged change or a review. `accepted` has no id when an agent added it. */
const documentOf = (
  of: ChangeTarget,
  value: Record<string, unknown>,
  accepted: boolean,
  as: As
) => {
  if (of.kind === "profile") return { ...resumeOf(value, as) };
  const tree = applicationTree(toApplication(value, emptyProfile()));
  const id = accepted && value.id === undefined ? undefined : of.id;
  return as(value, { ...tree, id });
};

type Shape = z.infer<typeof exportShape>;

/** `data` with each of its documents as `as` makes it. */
const withDocuments = (data: Shape, as: As): DataExport => {
  const pendingOf = (of: ChangeTarget, value: z.infer<typeof pending>) =>
    value && { ...value, accepted: documentOf(of, value.accepted, true, as) };
  return {
    ...data,
    version: EXPORT_VERSION,
    profile: {
      resume: resumeOf(data.profile.resume, as),
      updatedAt: data.profile.updatedAt,
      pending: pendingOf({ kind: "profile" }, data.profile.pending),
    },
    applications: data.applications.map(({ updatedAt, pending, ...application }) => ({
      ...as(application, normalizeApplication(application, emptyProfile())),
      updatedAt,
      pending: pendingOf({ kind: "application", id: application.id }, pending),
    })),
    changes: data.changes.map(({ before, ...change }) => ({
      ...change,
      before: before && {
        current: documentOf(change.target, before.current, false, as),
        pending: pendingOf(change.target, before.pending),
      },
    })),
  };
};

/** What Tailory holds, as Export writes it. */
export const toExportFile = (data: DataExport) => withDocuments(data as unknown as Shape, asStored);

const distinct = (items: readonly { id: string }[]) => {
  if (new Set(items.map((item) => item.id)).size !== items.length) throw refused(DAMAGED);
};

const readExport = (bytes: Uint8Array): DataExport => {
  const json = readJson(bytes);
  if (!isRecord(json) || json.format !== EXPORT_FORMAT) throw refused(NOT_AN_EXPORT);
  if (typeof json.version === "number") {
    if (json.version > EXPORT_VERSION) throw refused(NEWER);
    if (json.version < 2) throw refused(EARLIER);
  }
  const data = check(exportShape, json);
  const { profile } = data;
  // Without a time there is no profile, so there is nothing it could hold.
  const empty = () => sameJson(filled(resumeOf(profile.resume, asStored)), filled(emptyProfile()));
  if (!profile.updatedAt && (profile.pending || !empty())) throw refused(DAMAGED);
  distinct(data.applications);
  distinct(data.changes);
  return keepSentIn(withDocuments(data, unchanged));
};

/** The export in a file, as it is to be stored. Throws DataError with why it can't be restored. */
export const parseExport = (bytes: Uint8Array): DataExport => {
  try {
    return readExport(bytes);
  } catch (error) {
    if (error instanceof DataError) throw error;
    // Whatever else the file trips over, Tailory didn't write it that way.
    console.error(error);
    throw refused(DAMAGED);
  }
};

export const summarizeExport = (data: DataExport): ExportSummary => ({
  name: data.profile.resume.basics.name,
  entries: countItems(data.profile.resume).entries,
  applications: data.applications.length,
  waiting: countWaiting(data),
  exportedAt: data.exportedAt,
});

/** A refusal as the page shows it: a sentence. */
const refusal = (error: unknown) => {
  if (!(error instanceof DataError)) throw error;
  return { ok: false as const, error: `${error.message}.` };
};

/** Undoes the last restore, if the copy it would bring back is still the one made at `until`. */
export const undoFromSettings = (db: Db, until: string): RestoreReply => {
  try {
    undoRestore(db, until);
    return { ok: true };
  } catch (error) {
    return refusal(error);
  }
};

const preview = (db: Db, data: DataExport): RestorePreview => {
  const { current, copy, drops } = planRestore(db, data);
  return {
    summary: summarizeExport(data),
    undo: copy === current ? "here" : copy && { until: copy.exportedAt },
    drops: drops && summarizeExport(drops),
  };
};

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
 * that would do. `?drops` says which copy the person agreed to delete.
 */
export const handleRestore = async (request: Request): Promise<Response> => {
  // A page on another site can't send this type without asking first, and nothing here allows it.
  if (request.method !== "POST" || request.headers.get("content-type") !== "application/json") {
    return answer(405, { ok: false, error: "Restore from Settings." });
  }
  const body = await readBody(request);
  if (!body) return answer(413, { ok: false, error: TOO_LARGE });
  const { searchParams } = new URL(request.url);
  try {
    const data = parseExport(body);
    if (searchParams.has("preview")) {
      return answer(200, { ok: true, preview: preview(getDb(), data) });
    }
    restoreEverything(getDb(), data, searchParams.get("drops"));
    return answer(200, { ok: true });
  } catch (error) {
    // A refused file is an answer, not a failed request.
    return answer(200, refusal(error));
  }
};
