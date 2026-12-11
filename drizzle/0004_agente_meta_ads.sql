CREATE TYPE "public"."ad_platform" AS ENUM('meta', 'google');--> statement-breakpoint
CREATE TYPE "public"."agent_alert_kind" AS ENUM('overspend_month', 'pace_above', 'pace_below', 'low_balance', 'no_spend_active', 'collection_failed', 'run_missed', 'balance_unknown', 'unsupported_currency');--> statement-breakpoint
CREATE TYPE "public"."agent_alert_severity" AS ENUM('critical', 'warning', 'info');--> statement-breakpoint
CREATE TYPE "public"."agent_alert_state" AS ENUM('open', 'acknowledged', 'resolved');--> statement-breakpoint
CREATE TYPE "public"."agent_name" AS ENUM('meta_ads');--> statement-breakpoint
CREATE TYPE "public"."agent_run_status" AS ENUM('running', 'ok', 'failed');--> statement-breakpoint
CREATE TYPE "public"."agent_run_trigger" AS ENUM('scheduled', 'manual');--> statement-breakpoint
CREATE TABLE "ad_account_balance" (
	"ad_account_id" uuid PRIMARY KEY NOT NULL,
	"balance_cents" integer NOT NULL,
	"collected_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ad_account_budgets" (
	"ad_account_id" uuid NOT NULL,
	"month" text NOT NULL,
	"budget_cents" integer NOT NULL,
	CONSTRAINT "ad_account_budgets_ad_account_id_month_pk" PRIMARY KEY("ad_account_id","month")
);
--> statement-breakpoint
CREATE TABLE "ad_account_collected_days" (
	"ad_account_id" uuid NOT NULL,
	"day" date NOT NULL,
	"collected_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ad_account_collected_days_ad_account_id_day_pk" PRIMARY KEY("ad_account_id","day")
);
--> statement-breakpoint
CREATE TABLE "ad_account_daily" (
	"ad_account_id" uuid NOT NULL,
	"day" date NOT NULL,
	"spend_cents" integer DEFAULT 0 NOT NULL,
	"impressions" integer DEFAULT 0 NOT NULL,
	"clicks" integer DEFAULT 0 NOT NULL,
	"leads" integer,
	"collected_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ad_account_daily_ad_account_id_day_pk" PRIMARY KEY("ad_account_id","day")
);
--> statement-breakpoint
CREATE TABLE "ad_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" uuid NOT NULL,
	"platform" "ad_platform" NOT NULL,
	"external_account_id" text NOT NULL,
	"name" text NOT NULL,
	"monthly_budget_cents" integer,
	"pace_tolerance_pct" integer DEFAULT 10 NOT NULL,
	"pace_min_diff_cents" integer DEFAULT 20000 NOT NULL,
	"is_prepaid" boolean DEFAULT false NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ad_accounts_platform_external_uniq" UNIQUE("platform","external_account_id")
);
--> statement-breakpoint
CREATE TABLE "agent_alerts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"agent" "agent_name" NOT NULL,
	"client_id" uuid,
	"ad_account_id" uuid,
	"kind" "agent_alert_kind" NOT NULL,
	"severity" "agent_alert_severity" NOT NULL,
	"state" "agent_alert_state" DEFAULT 'open' NOT NULL,
	"title" text NOT NULL,
	"detail" text NOT NULL,
	"metrics" jsonb NOT NULL,
	"data_as_of" date,
	"dedupe_key" text NOT NULL,
	"last_notified_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_task_id" uuid,
	"acknowledged_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "agent_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"agent" "agent_name" NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"status" "agent_run_status" DEFAULT 'running' NOT NULL,
	"accounts_read" integer DEFAULT 0 NOT NULL,
	"alerts_opened" integer DEFAULT 0 NOT NULL,
	"error" text
);
--> statement-breakpoint
ALTER TABLE "ad_account_balance" ADD CONSTRAINT "ad_account_balance_ad_account_id_ad_accounts_id_fk" FOREIGN KEY ("ad_account_id") REFERENCES "public"."ad_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ad_account_budgets" ADD CONSTRAINT "ad_account_budgets_ad_account_id_ad_accounts_id_fk" FOREIGN KEY ("ad_account_id") REFERENCES "public"."ad_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ad_account_collected_days" ADD CONSTRAINT "ad_account_collected_days_ad_account_id_ad_accounts_id_fk" FOREIGN KEY ("ad_account_id") REFERENCES "public"."ad_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ad_account_daily" ADD CONSTRAINT "ad_account_daily_ad_account_id_ad_accounts_id_fk" FOREIGN KEY ("ad_account_id") REFERENCES "public"."ad_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ad_accounts" ADD CONSTRAINT "ad_accounts_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_alerts" ADD CONSTRAINT "agent_alerts_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_alerts" ADD CONSTRAINT "agent_alerts_ad_account_id_ad_accounts_id_fk" FOREIGN KEY ("ad_account_id") REFERENCES "public"."ad_accounts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_alerts" ADD CONSTRAINT "agent_alerts_created_task_id_tasks_id_fk" FOREIGN KEY ("created_task_id") REFERENCES "public"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_alerts" ADD CONSTRAINT "agent_alerts_acknowledged_by_users_id_fk" FOREIGN KEY ("acknowledged_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ad_accounts_client_id_idx" ON "ad_accounts" USING btree ("client_id");--> statement-breakpoint
CREATE UNIQUE INDEX "agent_alerts_open_dedupe_uniq" ON "agent_alerts" USING btree ("dedupe_key") WHERE "agent_alerts"."state" = 'open';--> statement-breakpoint
CREATE INDEX "agent_alerts_client_state_idx" ON "agent_alerts" USING btree ("client_id","state");--> statement-breakpoint
CREATE INDEX "agent_alerts_state_notified_idx" ON "agent_alerts" USING btree ("state","last_notified_at");--> statement-breakpoint
CREATE INDEX "agent_runs_agent_started_idx" ON "agent_runs" USING btree ("agent","started_at");--> statement-breakpoint
ALTER TABLE "agent_runs" ADD COLUMN "trigger" "agent_run_trigger" DEFAULT 'scheduled' NOT NULL;
--> statement-breakpoint
INSERT INTO "ad_account_budgets" ("ad_account_id", "month", "budget_cents") SELECT "id", to_char(now() AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM'), "monthly_budget_cents" FROM "ad_accounts" WHERE "monthly_budget_cents" IS NOT NULL;
