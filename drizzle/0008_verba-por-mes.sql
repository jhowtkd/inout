CREATE TABLE "ad_account_budgets" (
	"ad_account_id" uuid NOT NULL,
	"month" text NOT NULL,
	"budget_cents" integer NOT NULL,
	CONSTRAINT "ad_account_budgets_ad_account_id_month_pk" PRIMARY KEY("ad_account_id","month")
);
--> statement-breakpoint
ALTER TABLE "ad_account_budgets" ADD CONSTRAINT "ad_account_budgets_ad_account_id_ad_accounts_id_fk" FOREIGN KEY ("ad_account_id") REFERENCES "public"."ad_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
INSERT INTO "ad_account_budgets" ("ad_account_id", "month", "budget_cents") SELECT "id", to_char(now() AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM'), "monthly_budget_cents" FROM "ad_accounts" WHERE "monthly_budget_cents" IS NOT NULL;
