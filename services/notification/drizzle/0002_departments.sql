CREATE TABLE "department_notices" (
	"id" text PRIMARY KEY NOT NULL,
	"exam_id" text NOT NULL,
	"revision" integer NOT NULL,
	"department" integer NOT NULL,
	"payload" jsonb NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"delivered_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "selection" (
	"exam_id" text NOT NULL,
	"revision" integer NOT NULL,
	"application_no" text NOT NULL,
	"rank" integer NOT NULL,
	"department" integer NOT NULL,
	CONSTRAINT "selection_exam_id_revision_application_no_pk" PRIMARY KEY("exam_id","revision","application_no")
);
--> statement-breakpoint
ALTER TABLE "contacts" ADD COLUMN "name" text;--> statement-breakpoint
ALTER TABLE "revisions" ADD COLUMN "reason" text;--> statement-breakpoint
ALTER TABLE "revisions" ADD COLUMN "planned" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX "notices_due" ON "department_notices" USING btree ("next_attempt_at") WHERE "department_notices"."state" = 'pending';--> statement-breakpoint
CREATE INDEX "selection_by_department" ON "selection" USING btree ("exam_id","revision","department");