-- Aditiva e compatível com a versão que está no ar: duas colunas nullable e um índice único parcial.
-- A versão anterior ignora as colunas e nunca as grava; as tarefas que ela cria ficam com external_ref nulo,
-- e o índice só vale para quem tem external_ref, então nada que ela escreve o viola. Pode rodar de novo (IF NOT EXISTS).
ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "external_ref" text;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "external_synced_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "tasks_external_ref_unique" ON "tasks" USING btree ("external_ref") WHERE "tasks"."external_ref" is not null;
