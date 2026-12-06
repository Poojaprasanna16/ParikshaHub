CREATE TABLE "applicants" (
	"applicant_id" uuid PRIMARY KEY NOT NULL,
	"application_no" text NOT NULL,
	CONSTRAINT "applicants_application_no_unique" UNIQUE("application_no")
);
--> statement-breakpoint
CREATE TABLE "results" (
	"exam_id" text NOT NULL,
	"revision" integer NOT NULL,
	"application_no" text NOT NULL,
	"rank" integer NOT NULL,
	"normalised" numeric(8, 2) NOT NULL,
	"raw" numeric(6, 2) NOT NULL,
	"correct" integer NOT NULL,
	"wrong" integer NOT NULL,
	"shift" integer NOT NULL,
	"image_sha256" text NOT NULL,
	CONSTRAINT "results_exam_id_revision_application_no_pk" PRIMARY KEY("exam_id","revision","application_no")
);
--> statement-breakpoint
CREATE TABLE "revisions" (
	"exam_id" text NOT NULL,
	"revision" integer NOT NULL,
	"received" bigint DEFAULT 0 NOT NULL,
	"expected" integer,
	"publish_at" timestamp with time zone,
	"reason" text,
	"key_version" integer,
	"normalisation_version" integer,
	"hash" text,
	CONSTRAINT "revisions_exam_id_revision_pk" PRIMARY KEY("exam_id","revision")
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
CREATE INDEX "by_rank" ON "results" USING btree ("exam_id","revision","rank","application_no");--> statement-breakpoint
CREATE INDEX "outbox_unpublished" ON "outbox" USING btree ("seq") WHERE "outbox"."published_at" is null;