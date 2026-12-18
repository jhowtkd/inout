-- Aditiva e compatível com a versão que está no ar: um valor novo no enum e uma coluna nullable.
-- A versão anterior ignora a coluna e nunca grava o valor novo. O ADD VALUE só adiciona
-- (nenhum valor novo é usado nesta migração, então ela pode rodar dentro da transação do migrador).
ALTER TYPE "public"."task_event_kind" ADD VALUE IF NOT EXISTS 'status_reverted';--> statement-breakpoint
ALTER TABLE "task_events" ADD COLUMN IF NOT EXISTS "from_position" integer;
