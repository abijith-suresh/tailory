import type { Db } from "../db";

/** Who makes a write: the user in the web app, or an agent, by its client name when known. */
export type Actor = { kind: "user" } | { kind: "agent"; client: string | null };

/** The database, and who a write acts as: `actor` is recorded on each change it makes. */
export type DataContext = { db: Db; actor: Actor };

/** What a write leaves stored, and whether it changed anything. */
export type Written<T> = T & { changed: boolean };

export type DataErrorCode = "not_found" | "conflict" | "invalid";

/**
 * A data call that can't go ahead: the row isn't this user's (or doesn't exist), has moved on, or
 * the input isn't usable.
 */
export class DataError extends Error {
  readonly code: DataErrorCode;
  constructor(code: DataErrorCode, message: string) {
    super(message);
    this.name = "DataError";
    this.code = code;
  }
}

export const notFound = (what: string) => new DataError("not_found", `${what} not found`);

/** JSON with object keys sorted, so two values compare equal whatever order their keys are in. */
const canonical = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, canonical((value as Record<string, unknown>)[key])])
    );
  }
  return value;
};

/** Whether two JSON values hold the same data. `undefined` and `null` count as the same. */
export const sameJson = (a: unknown, b: unknown) =>
  JSON.stringify(canonical(a ?? null)) === JSON.stringify(canonical(b ?? null));
