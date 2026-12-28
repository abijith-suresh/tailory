import type { Db } from "../db";

/** Who makes a write: the user in the web app, or an agent, by its client name when known. */
export type Actor = { kind: "user" } | { kind: "agent"; client: string | null };

/** The database, and who a write acts as: `actor` is recorded on each change it makes. */
export type DataContext = { db: Db; actor: Actor };

/** What a write leaves stored, and whether it changed anything. */
export type Written<T> = T & { changed: boolean };

export type DataErrorCode = "not_found" | "conflict" | "invalid" | "sent";

/**
 * A data call that can't go ahead: the row isn't this user's (or doesn't exist), has moved on, or
 * the input isn't usable, or the resume it would change was sent.
 */
export class DataError extends Error {
  readonly code: DataErrorCode;
  /** The field that can't be as given, where it is one. */
  readonly field?: string;
  constructor(code: DataErrorCode, message: string, field?: string) {
    super(message);
    this.name = "DataError";
    this.code = code;
    this.field = field;
  }
}

export const notFound = (what: string) => new DataError("not_found", `${what} not found`);
