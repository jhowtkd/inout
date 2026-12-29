CREATE TABLE "ad_account_active_ads" (
	"ad_account_id" uuid PRIMARY KEY NOT NULL,
	"count" integer NOT NULL,
	"synced_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "agent_alerts" ADD COLUMN "state_before_archive" "agent_alert_state";--> statement-breakpoint
ALTER TABLE "ad_account_active_ads" ADD CONSTRAINT "ad_account_active_ads_ad_account_id_ad_accounts_id_fk" FOREIGN KEY ("ad_account_id") REFERENCES "public"."ad_accounts"("id") ON DELETE cascade ON UPDATE no action;