CREATE TABLE "assistant_overviews" (
	"user_id" uuid NOT NULL,
	"day" date NOT NULL,
	"admin" boolean NOT NULL,
	"packet" jsonb NOT NULL,
	"answer" text NOT NULL,
	"input_tokens" integer NOT NULL,
	"output_tokens" integer NOT NULL,
	"model" text,
	"duration_ms" integer NOT NULL,
	"error" text,
	"generated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "assistant_overviews_user_id_day_pk" PRIMARY KEY("user_id","day")
);
--> statement-breakpoint
CREATE TABLE "assistant_refreshes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "assistant_overviews" ADD CONSTRAINT "assistant_overviews_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_refreshes" ADD CONSTRAINT "assistant_refreshes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "assistant_refresh_owner_idx" ON "assistant_refreshes" USING btree ("user_id","created_at");