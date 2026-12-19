CREATE TYPE "public"."agent_run_request_status" AS ENUM('pending', 'running', 'done', 'failed');--> statement-breakpoint
CREATE TABLE "agent_run_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"agent" "agent_name" NOT NULL,
	"requested_by" uuid NOT NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"status" "agent_run_request_status" DEFAULT 'pending' NOT NULL,
	"run_id" uuid
);
--> statement-breakpoint
ALTER TABLE "agent_run_requests" ADD CONSTRAINT "agent_run_requests_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_run_requests" ADD CONSTRAINT "agent_run_requests_run_id_agent_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."agent_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "agent_run_requests_live_uniq" ON "agent_run_requests" USING btree ("agent") WHERE "agent_run_requests"."status" in ('pending', 'running');--> statement-breakpoint
CREATE INDEX "agent_run_requests_requested_idx" ON "agent_run_requests" USING btree ("agent","requested_at");