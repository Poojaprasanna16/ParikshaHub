CREATE TABLE "answer_keys" (
	"exam_id" text NOT NULL,
	"version" integer NOT NULL,
	"kind" text NOT NULL,
	"shifts" jsonb NOT NULL,
	CONSTRAINT "answer_keys_exam_id_version_pk" PRIMARY KEY("exam_id","version")
);
--> statement-breakpoint
CREATE TABLE "applicant_numbers" (
	"applicant_id" uuid PRIMARY KEY NOT NULL,
	"application_no" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "attendance" (
	"exam_id" text NOT NULL,
	"application_no" text NOT NULL,
	"present" boolean NOT NULL,
	"recorded_at" timestamp with time zone NOT NULL,
	CONSTRAINT "attendance_exam_id_application_no_pk" PRIMARY KEY("exam_id","application_no")
);
--> statement-breakpoint
CREATE TABLE "batch_files" (
	"exam_id" text NOT NULL,
	"batch_id" text NOT NULL,
	"hub_id" text NOT NULL,
	"sha256" text NOT NULL,
	CONSTRAINT "batch_files_exam_id_batch_id_sha256_pk" PRIMARY KEY("exam_id","batch_id","sha256")
);
--> statement-breakpoint
CREATE TABLE "exams" (
	"id" text PRIMARY KEY NOT NULL,
	"publish_at" timestamp with time zone,
	"published_normalisation" integer
);
--> statement-breakpoint
CREATE TABLE "images" (
	"exam_id" text NOT NULL,
	"sha256" text NOT NULL,
	"object_key" text NOT NULL,
	"status" text DEFAULT 'received' NOT NULL,
	"application_no" text,
	"note" text,
	CONSTRAINT "images_exam_id_sha256_pk" PRIMARY KEY("exam_id","sha256")
);
--> statement-breakpoint
CREATE TABLE "normalisations" (
	"exam_id" text NOT NULL,
	"version" integer NOT NULL,
	"key_version" integer NOT NULL,
	"input_hash" text NOT NULL,
	"statistics" jsonb NOT NULL,
	CONSTRAINT "normalisations_exam_id_version_pk" PRIMARY KEY("exam_id","version")
);
--> statement-breakpoint
CREATE TABLE "normalised_scores" (
	"exam_id" text NOT NULL,
	"version" integer NOT NULL,
	"application_no" text NOT NULL,
	"normalised" numeric(8, 2) NOT NULL,
	CONSTRAINT "normalised_scores_exam_id_version_application_no_pk" PRIMARY KEY("exam_id","version","application_no")
);
--> statement-breakpoint
CREATE TABLE "scores" (
	"exam_id" text NOT NULL,
	"application_no" text NOT NULL,
	"key_version" integer NOT NULL,
	"image_sha256" text NOT NULL,
	"correct" integer NOT NULL,
	"wrong" integer NOT NULL,
	"raw" numeric(6, 2) NOT NULL,
	CONSTRAINT "scores_exam_id_key_version_application_no_pk" PRIMARY KEY("exam_id","key_version","application_no")
);
--> statement-breakpoint
CREATE TABLE "sheets" (
	"seq" bigserial NOT NULL,
	"exam_id" text NOT NULL,
	"application_no" text NOT NULL,
	"shift" integer NOT NULL,
	"image_sha256" text NOT NULL,
	"answers" text,
	"reviewed_by_hand" boolean DEFAULT false NOT NULL,
	CONSTRAINT "sheets_exam_id_application_no_pk" PRIMARY KEY("exam_id","application_no"),
	CONSTRAINT "sheets_seq_unique" UNIQUE("seq")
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
CREATE INDEX "batch_files_by_hash" ON "batch_files" USING btree ("exam_id","sha256");--> statement-breakpoint
CREATE UNIQUE INDEX "one_per_input" ON "normalisations" USING btree ("exam_id","key_version","input_hash");--> statement-breakpoint
CREATE INDEX "outbox_unpublished" ON "outbox" USING btree ("seq") WHERE "outbox"."published_at" is null;