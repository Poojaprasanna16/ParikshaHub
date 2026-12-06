CREATE TABLE "assignment_changes" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"run_id" uuid NOT NULL,
	"applicant_id" uuid NOT NULL,
	"from_centre" integer NOT NULL,
	"from_shift" integer NOT NULL,
	"from_seat" integer NOT NULL,
	"to_centre" integer NOT NULL,
	"to_shift" integer NOT NULL,
	"to_seat" integer NOT NULL,
	"reason" text NOT NULL,
	"changed_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "centres" ADD COLUMN "cancelled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX "changes_by_applicant" ON "assignment_changes" USING btree ("applicant_id");