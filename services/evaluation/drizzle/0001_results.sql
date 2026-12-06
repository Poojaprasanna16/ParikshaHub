CREATE TABLE "result_revisions" (
	"exam_id" text NOT NULL,
	"revision" integer NOT NULL,
	"normalisation_version" integer NOT NULL,
	"key_version" integer NOT NULL,
	"publish_at" timestamp with time zone NOT NULL,
	"reason" text NOT NULL,
	"row_count" integer,
	"hash" text,
	CONSTRAINT "result_revisions_exam_id_revision_pk" PRIMARY KEY("exam_id","revision")
);
--> statement-breakpoint
ALTER TABLE "applicant_numbers" ADD COLUMN "date_of_birth" text;