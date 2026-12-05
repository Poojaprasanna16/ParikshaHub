CREATE TABLE "allocation_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"cohort" text NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"error" text,
	"committed" boolean DEFAULT false NOT NULL,
	"requested_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "assignments" (
	"run_id" uuid NOT NULL,
	"applicant_id" uuid NOT NULL,
	"application_no" text NOT NULL,
	"centre_id" integer NOT NULL,
	"shift" integer NOT NULL,
	"seat_no" integer NOT NULL,
	"capacity" integer NOT NULL,
	"preference_rank" integer NOT NULL,
	CONSTRAINT "assignments_run_id_applicant_id_pk" PRIMARY KEY("run_id","applicant_id"),
	CONSTRAINT "seat_exists" CHECK ("assignments"."seat_no" between 1 and "assignments"."capacity"),
	CONSTRAINT "shift_exists" CHECK ("assignments"."shift" between 1 and 3)
);
--> statement-breakpoint
CREATE TABLE "candidates" (
	"cohort" text NOT NULL,
	"applicant_id" uuid NOT NULL,
	"application_no" text NOT NULL,
	"name" text NOT NULL,
	"date_of_birth" text NOT NULL,
	"applied_at" timestamp with time zone NOT NULL,
	"district1" integer NOT NULL,
	"district2" integer NOT NULL,
	"district3" integer NOT NULL,
	"needs_ground_floor" boolean NOT NULL,
	"needs_scribe" boolean NOT NULL,
	CONSTRAINT "candidates_cohort_applicant_id_pk" PRIMARY KEY("cohort","applicant_id")
);
--> statement-breakpoint
CREATE TABLE "centres" (
	"id" integer PRIMARY KEY NOT NULL,
	"district" integer NOT NULL,
	"seats" integer NOT NULL,
	"ground_seats" integer NOT NULL,
	CONSTRAINT "ground_within_seats" CHECK ("centres"."ground_seats" between 0 and "centres"."seats")
);
--> statement-breakpoint
CREATE TABLE "inbox" (
	"consumer" text NOT NULL,
	"event_id" uuid NOT NULL,
	"processed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inbox_consumer_event_id_pk" PRIMARY KEY("consumer","event_id")
);
--> statement-breakpoint
CREATE TABLE "outbox" (
	"seq" bigserial PRIMARY KEY NOT NULL,
	"event_id" uuid NOT NULL,
	"type" text NOT NULL,
	"envelope" jsonb NOT NULL,
	"published_at" timestamp with time zone,
	CONSTRAINT "outbox_event_id_unique" UNIQUE("event_id")
);
--> statement-breakpoint
CREATE UNIQUE INDEX "one_committed_run_per_cohort" ON "allocation_runs" USING btree ("cohort") WHERE "allocation_runs"."committed";--> statement-breakpoint
CREATE UNIQUE INDEX "one_candidate_per_seat" ON "assignments" USING btree ("run_id","centre_id","shift","seat_no");--> statement-breakpoint
CREATE INDEX "outbox_unpublished" ON "outbox" USING btree ("seq") WHERE "outbox"."published_at" is null;