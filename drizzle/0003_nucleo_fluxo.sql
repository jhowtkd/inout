CREATE TYPE "public"."activity_area" AS ENUM('service', 'creative', 'traffic', 'automation', 'management');--> statement-breakpoint
CREATE TYPE "public"."task_event_actor" AS ENUM('user', 'system', 'agent');--> statement-breakpoint
CREATE TYPE "public"."task_event_kind" AS ENUM('created', 'status_changed', 'assignee_changed', 'due_changed', 'moved', 'field_changed', 'archived');--> statement-breakpoint
CREATE TYPE "public"."task_source" AS ENUM('manual', 'agent');--> statement-breakpoint
CREATE TYPE "public"."user_role" AS ENUM('admin', 'manager', 'member');--> statement-breakpoint
CREATE TABLE "activity_types" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"area" "activity_area" NOT NULL,
	"skips_internal_review" boolean DEFAULT false NOT NULL,
	"is_umbrella" boolean DEFAULT false NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "task_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"task_id" uuid NOT NULL,
	"actor_type" "task_event_actor" NOT NULL,
	"actor_user_id" uuid,
	"actor_label" text,
	"kind" "task_event_kind" NOT NULL,
	"from" jsonb,
	"to" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workstreams" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" uuid NOT NULL,
	"name" text NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "parent_id" uuid;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "activity_type_id" uuid;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "workstream_id" uuid;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "source" "task_source" DEFAULT 'manual' NOT NULL;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "copy_url" text;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "kv_url" text;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "creative_url" text;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "landing_page_url" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "role" "user_role" DEFAULT 'member' NOT NULL;--> statement-breakpoint
ALTER TABLE "tasks" ALTER COLUMN "status" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "tasks" ALTER COLUMN "status" SET DEFAULT 'not_started'::text;--> statement-breakpoint
UPDATE "tasks" SET "status" = 'internal_review' WHERE "status" = 'review';--> statement-breakpoint
DROP TYPE "public"."task_status";--> statement-breakpoint
CREATE TYPE "public"."task_status" AS ENUM('not_started', 'briefing', 'todo', 'in_progress', 'internal_review', 'client_review', 'awaiting_client', 'done');--> statement-breakpoint
ALTER TABLE "tasks" ALTER COLUMN "status" SET DEFAULT 'not_started'::"public"."task_status";--> statement-breakpoint
ALTER TABLE "tasks" ALTER COLUMN "status" SET DATA TYPE "public"."task_status" USING "status"::"public"."task_status";--> statement-breakpoint
LOCK TABLE "subtasks" IN ACCESS EXCLUSIVE MODE;--> statement-breakpoint
LOCK TABLE "tasks" IN ACCESS EXCLUSIVE MODE;--> statement-breakpoint
INSERT INTO "tasks" ("client_id", "parent_id", "title", "status", "priority", "source", "position", "created_at")
	SELECT "t"."client_id", "s"."task_id", "s"."label",
		CASE WHEN "s"."done" THEN 'done'::"public"."task_status" ELSE 'not_started'::"public"."task_status" END,
		'normal'::"public"."task_priority", "s"."source"::text::"public"."task_source", "s"."position", "s"."created_at"
	FROM "subtasks" AS "s" JOIN "tasks" AS "t" ON "t"."id" = "s"."task_id";--> statement-breakpoint
INSERT INTO "task_events" ("task_id", "actor_type", "actor_label", "kind")
	SELECT "id", 'system', 'migração', 'created' FROM "tasks" WHERE "parent_id" IS NOT NULL;--> statement-breakpoint
DROP TABLE "subtasks";--> statement-breakpoint
DROP TYPE "public"."subtask_source";--> statement-breakpoint
INSERT INTO "activity_types" ("name", "area", "position", "is_umbrella") VALUES
	('Briefing', 'service', 0, false),
	('Design', 'creative', 1, false),
	('Copy', 'creative', 2, false),
	('Disparo e-mail', 'automation', 3, false),
	('Landing page', 'creative', 4, false),
	('Automação MKT', 'automation', 5, false),
	('Relatório Final', 'management', 6, false),
	('Dashboard', 'traffic', 7, false),
	('Tráfego pago', 'traffic', 8, false),
	('Tarefa Guarda-chuva', 'management', 9, true),
	('Revisão campanha', 'traffic', 10, false),
	('Planejamento', 'management', 11, false),
	('Pagamento Mídia/NF', 'management', 12, false),
	('Cronograma Social Media', 'creative', 13, false),
	('Edição de Vídeo', 'creative', 14, false),
	('Blogpost', 'creative', 15, false),
	('Setup', 'traffic', 16, false),
	('Atualização Dashboard', 'traffic', 17, false),
	('Gravação', 'creative', 18, false),
	('Trackeamento', 'traffic', 19, false);--> statement-breakpoint
ALTER TABLE "task_events" ADD CONSTRAINT "task_events_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_events" ADD CONSTRAINT "task_events_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workstreams" ADD CONSTRAINT "workstreams_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "activity_types_name_active_unique" ON "activity_types" USING btree ("name") WHERE "activity_types"."archived_at" is null;--> statement-breakpoint
CREATE INDEX "task_events_task_id_created_at_idx" ON "task_events" USING btree ("task_id","created_at");--> statement-breakpoint
CREATE INDEX "workstreams_client_id_idx" ON "workstreams" USING btree ("client_id");--> statement-breakpoint
CREATE UNIQUE INDEX "workstreams_client_name_active_unique" ON "workstreams" USING btree ("client_id","name") WHERE "workstreams"."archived_at" is null;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_parent_id_tasks_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_activity_type_id_activity_types_id_fk" FOREIGN KEY ("activity_type_id") REFERENCES "public"."activity_types"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_workstream_id_workstreams_id_fk" FOREIGN KEY ("workstream_id") REFERENCES "public"."workstreams"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tasks_parent_id_idx" ON "tasks" USING btree ("parent_id");--> statement-breakpoint
CREATE INDEX "tasks_workstream_id_idx" ON "tasks" USING btree ("workstream_id");--> statement-breakpoint
CREATE INDEX "tasks_activity_type_id_idx" ON "tasks" USING btree ("activity_type_id");
