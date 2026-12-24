-- Aditiva e compatível com a versão que está no ar: só dois valores novos no tipo, no fim da lista.
-- A versão anterior nunca grava nem consulta esses valores. Nenhum deles é usado nesta migração, então ela
-- pode rodar dentro da transação do migrador, e nenhuma linha é lida nem reescrita.
ALTER TYPE "public"."task_event_kind" ADD VALUE IF NOT EXISTS 'client_chased';--> statement-breakpoint
ALTER TYPE "public"."task_event_kind" ADD VALUE IF NOT EXISTS 'client_chase_reverted';
