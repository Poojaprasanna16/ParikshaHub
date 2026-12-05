ALTER TABLE "applicants" ALTER COLUMN "category" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "applicants" ALTER COLUMN "district_preferences" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "applicants" ALTER COLUMN "needs_ground_floor" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "applicants" ALTER COLUMN "needs_scribe" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "applicants" ALTER COLUMN "applied_at" DROP NOT NULL;