CREATE TABLE "objections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"applicant_id" uuid NOT NULL,
	"exam_id" text NOT NULL,
	"question" integer NOT NULL,
	"claimed_answer" text NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'awaiting_payment' NOT NULL,
	"decision_reason" text,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "one_objection_per_question" UNIQUE("applicant_id","exam_id","question")
);
--> statement-breakpoint
ALTER TABLE "payment_orders" DROP CONSTRAINT "one_order_per_applicant_and_purpose";--> statement-breakpoint
ALTER TABLE "payment_orders" ADD COLUMN "ref" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "objections" ADD CONSTRAINT "objections_applicant_id_applicants_id_fk" FOREIGN KEY ("applicant_id") REFERENCES "public"."applicants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "objections_by_question" ON "objections" USING btree ("exam_id","question","status");--> statement-breakpoint
ALTER TABLE "payment_orders" ADD CONSTRAINT "one_order_per_applicant_purpose_ref" UNIQUE("applicant_id","purpose","ref");