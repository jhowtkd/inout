-- Aditiva e compatível com a versão que está no ar: uma coluna nullable e dois valores novos no enum.
-- A versão anterior ignora a coluna e nunca grava os valores novos. Os dois ADD VALUE só adicionam
-- (nenhum valor novo é usado nesta migração, então ela pode rodar dentro da transação do migrador).
ALTER TYPE "public"."agent_alert_kind" ADD VALUE IF NOT EXISTS 'source_stale';--> statement-breakpoint
ALTER TYPE "public"."agent_alert_kind" ADD VALUE IF NOT EXISTS 'source_failed';--> statement-breakpoint
ALTER TABLE "ad_accounts" ADD COLUMN IF NOT EXISTS "nekt_source_slug" text;
