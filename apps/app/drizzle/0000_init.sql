CREATE TABLE "application" (
	"id" text PRIMARY KEY NOT NULL,
	"company" text NOT NULL,
	"role" text NOT NULL,
	"status" text NOT NULL,
	"archived" boolean NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"data" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "change" (
	"id" text PRIMARY KEY NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "change_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"target_kind" text NOT NULL,
	"target_id" text NOT NULL,
	"actor_kind" text NOT NULL,
	"actor_client" text,
	"summary" text NOT NULL,
	"before" jsonb,
	"after" jsonb,
	"undoes" text,
	"created_at" timestamp with time zone NOT NULL,
	"review" text DEFAULT 'kept' NOT NULL,
	"reviewed_at" timestamp with time zone,
	"reviewer_kind" text,
	"reviewer_client" text
);
--> statement-breakpoint
CREATE TABLE "profile" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"resume" jsonb NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "profile_single_row" CHECK ("profile"."id" = 1)
);
--> statement-breakpoint
CREATE INDEX "application_updated_at_idx" ON "application" USING btree ("updated_at");--> statement-breakpoint
CREATE INDEX "change_target_idx" ON "change" USING btree ("target_kind","target_id","seq");