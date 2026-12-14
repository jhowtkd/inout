CREATE TABLE "assistant_overview_leases" (
	"user_id" uuid NOT NULL,
	"day" date NOT NULL,
	"token" uuid DEFAULT gen_random_uuid() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "assistant_overview_leases_user_id_day_pk" PRIMARY KEY("user_id","day")
);
--> statement-breakpoint
ALTER TABLE "assistant_overviews" ADD COLUMN "scope_hash" text;--> statement-breakpoint
ALTER TABLE "assistant_overview_leases" ADD CONSTRAINT "assistant_overview_leases_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;