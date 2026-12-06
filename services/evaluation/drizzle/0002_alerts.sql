CREATE TABLE "alerts" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"exam_id" text NOT NULL,
	"kind" text NOT NULL,
	"subject" text NOT NULL,
	"message" text NOT NULL,
	"raised_at" timestamp with time zone DEFAULT now() NOT NULL,
	"handled_at" timestamp with time zone
);
--> statement-breakpoint
CREATE UNIQUE INDEX "one_alert_per_cause" ON "alerts" USING btree ("exam_id","kind","subject");