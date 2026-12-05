CREATE TABLE "admit_cards" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"seq" bigserial NOT NULL,
	"cohort" text NOT NULL,
	"applicant_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"object_key" text,
	CONSTRAINT "admit_cards_seq_unique" UNIQUE("seq")
);
--> statement-breakpoint
CREATE TABLE "candidate_photos" (
	"applicant_id" uuid PRIMARY KEY NOT NULL,
	"object_key" text NOT NULL,
	"content_type" text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "one_row_per_card_version" ON "admit_cards" USING btree ("cohort","applicant_id","version");--> statement-breakpoint
CREATE UNIQUE INDEX "one_live_card_per_candidate" ON "admit_cards" USING btree ("cohort","applicant_id") WHERE "admit_cards"."status" <> 'revoked';--> statement-breakpoint
CREATE INDEX "cards_pending" ON "admit_cards" USING btree ("cohort","seq") WHERE "admit_cards"."status" = 'pending';