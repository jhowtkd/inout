ALTER TYPE "public"."agent_alert_kind" ADD VALUE 'balance_unknown';--> statement-breakpoint
CREATE TABLE "ad_account_collected_days" (
	"ad_account_id" uuid NOT NULL,
	"day" date NOT NULL,
	"collected_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ad_account_collected_days_ad_account_id_day_pk" PRIMARY KEY("ad_account_id","day")
);
--> statement-breakpoint
ALTER TABLE "ad_account_collected_days" ADD CONSTRAINT "ad_account_collected_days_ad_account_id_ad_accounts_id_fk" FOREIGN KEY ("ad_account_id") REFERENCES "public"."ad_accounts"("id") ON DELETE cascade ON UPDATE no action;