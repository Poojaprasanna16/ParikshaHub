CREATE TABLE "contacts" (
	"applicant_id" uuid PRIMARY KEY NOT NULL,
	"application_no" text NOT NULL,
	"phone" text,
	CONSTRAINT "contacts_application_no_unique" UNIQUE("application_no")
);
--> statement-breakpoint
CREATE TABLE "deliveries" (
	"notification_id" uuid NOT NULL,
	"channel" text NOT NULL,
	"state" text NOT NULL,
	"vendor_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "deliveries_notification_id_channel_pk" PRIMARY KEY("notification_id","channel")
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"exam_id" text NOT NULL,
	"revision" integer NOT NULL,
	"application_no" text NOT NULL,
	"rank" integer NOT NULL,
	"normalised" numeric(8, 2) NOT NULL,
	"reached_at" timestamp with time zone,
	"reached_via" text
);
--> statement-breakpoint
CREATE TABLE "revisions" (
	"exam_id" text NOT NULL,
	"revision" integer NOT NULL,
	"received" bigint DEFAULT 0 NOT NULL,
	"expected" integer,
	"publish_at" timestamp with time zone,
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
CREATE INDEX "by_state" ON "deliveries" USING btree ("state","updated_at");--> statement-breakpoint
CREATE UNIQUE INDEX "one_per_candidate_revision" ON "notifications" USING btree ("exam_id","revision","application_no");--> statement-breakpoint
CREATE INDEX "by_reach" ON "notifications" USING btree ("exam_id","revision","reached_at");--> statement-breakpoint
CREATE INDEX "outbox_unpublished" ON "outbox" USING btree ("seq") WHERE "outbox"."published_at" is null;