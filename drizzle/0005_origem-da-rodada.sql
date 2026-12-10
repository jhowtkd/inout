CREATE TYPE "public"."agent_run_trigger" AS ENUM('scheduled', 'manual');--> statement-breakpoint
ALTER TABLE "agent_runs" ADD COLUMN "trigger" "agent_run_trigger" DEFAULT 'scheduled' NOT NULL;