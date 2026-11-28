CREATE TYPE "public"."job_status" AS ENUM('new', 'saved', 'applied', 'screening', 'interview', 'offer', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."processed_email_status" AS ENUM('ok', 'skipped', 'failed');--> statement-breakpoint
CREATE TABLE "jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"company" text NOT NULL,
	"location" text,
	"link" text,
	"apply_email" text,
	"source" text DEFAULT 'other' NOT NULL,
	"posted_date" date,
	"email_id" text,
	"status" "job_status" DEFAULT 'new' NOT NULL,
	"notes" text,
	"dedupe_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"applied_at" timestamp with time zone,
	"draft_id" text
);
--> statement-breakpoint
CREATE TABLE "processed_emails" (
	"email_id" text PRIMARY KEY NOT NULL,
	"status" "processed_email_status" NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"error" text,
	"processed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "status_history" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"job_id" uuid NOT NULL,
	"status" "job_status" NOT NULL,
	"note" text,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "status_history" ADD CONSTRAINT "status_history_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."jobs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "jobs_link_unique" ON "jobs" USING btree ("link");--> statement-breakpoint
CREATE UNIQUE INDEX "jobs_dedupe_key_unique" ON "jobs" USING btree ("dedupe_key");--> statement-breakpoint
CREATE INDEX "jobs_status_idx" ON "jobs" USING btree ("status");--> statement-breakpoint
CREATE INDEX "jobs_company_idx" ON "jobs" USING btree (lower("company"));--> statement-breakpoint
CREATE INDEX "jobs_created_at_idx" ON "jobs" USING btree ("created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "jobs_posted_date_idx" ON "jobs" USING btree ("posted_date" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "processed_emails_processed_at_idx" ON "processed_emails" USING btree ("processed_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "status_history_job_idx" ON "status_history" USING btree ("job_id","changed_at");