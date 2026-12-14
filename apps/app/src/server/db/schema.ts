import type { Application, ApplicationStatus, ResumeSchema } from "@tailory/core";
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
} from "drizzle-orm/pg-core";

// One person's data: a single profile, their applications, and the change log.

/** The profile: the whole career history, in the resume shape core normalizes. One row. */
export const profile = pgTable(
  "profile",
  {
    id: integer("id").primaryKey().default(1),
    resume: jsonb("resume").$type<ResumeSchema>().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull(),
  },
  (table) => [check("profile_single_row", sql`${table.id} = 1`)]
);

/** The parts of an application kept in `application.data`; the rest are columns. */
export type ApplicationData = Omit<
  Application,
  "id" | "company" | "role" | "status" | "archived" | "createdAt"
>;

/**
 * One job applied for. The fields the board filters and sorts on are columns; everything else,
 * including how the resume is tailored, is one jsonb value that changes with the core model.
 */
export const application = pgTable(
  "application",
  {
    id: text("id").primaryKey(),
    company: text("company").notNull(),
    role: text("role").notNull(),
    status: text("status").$type<ApplicationStatus>().notNull(),
    archived: boolean("archived").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull(),
    data: jsonb("data").$type<ApplicationData>().notNull(),
  },
  (table) => [index("application_updated_at_idx").on(table.updatedAt)]
);

/** What a change was made to. */
export type ChangeTargetKind = "profile" | "application";

/** Who made a change: the person in the web app, or an agent through the command line. */
export type ActorKind = "user" | "agent";

/**
 * Where a change stands with the person: an agent's change waits as `pending` until they keep or
 * undo it. Their own changes are born `kept`.
 */
export const REVIEW_STATES = ["pending", "kept", "undone"] as const;
export type ReviewState = (typeof REVIEW_STATES)[number];

/**
 * The change log: one row per write, with the value before and after it, so a change can be shown
 * and undone. `before` is null when the write created the target and `after` when it deleted it.
 */
export const change = pgTable(
  "change",
  {
    id: text("id").primaryKey(),
    // Orders changes exactly; several can share a millisecond.
    seq: bigint("seq", { mode: "number" }).generatedAlwaysAsIdentity().notNull(),
    targetKind: text("target_kind").$type<ChangeTargetKind>().notNull(),
    // The application's id, or "profile" for the profile.
    targetId: text("target_id").notNull(),
    actorKind: text("actor_kind").$type<ActorKind>().notNull(),
    // The agent's name, from its environment.
    actorClient: text("actor_client"),
    summary: text("summary").notNull(),
    before: jsonb("before"),
    after: jsonb("after"),
    // The change this one undid, if it is an undo.
    undoes: text("undoes"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
    review: text("review").$type<ReviewState>().notNull().default("kept"),
    // When the change was kept or undone, and by whom. Set at birth for the person's own changes.
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    reviewerKind: text("reviewer_kind").$type<ActorKind>(),
    reviewerClient: text("reviewer_client"),
  },
  (table) => [index("change_target_idx").on(table.targetKind, table.targetId, table.seq)]
);
