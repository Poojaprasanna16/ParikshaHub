ALTER TABLE "notifications" ALTER COLUMN "rank" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "notifications" ALTER COLUMN "normalised" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "notifications" ADD COLUMN "kind" text DEFAULT 'result' NOT NULL;--> statement-breakpoint
ALTER TABLE "notifications" ADD COLUMN "message" text;