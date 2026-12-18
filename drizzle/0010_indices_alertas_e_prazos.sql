DROP INDEX "agent_alerts_open_dedupe_uniq";--> statement-breakpoint
CREATE INDEX "agent_alerts_ad_account_live_idx" ON "agent_alerts" USING btree ("ad_account_id") WHERE "agent_alerts"."state" <> 'resolved';--> statement-breakpoint
CREATE INDEX "tasks_due_at_id_idx" ON "tasks" USING btree ("due_at","id") WHERE "tasks"."due_at" is not null;--> statement-breakpoint
-- Live duplicates can exist because the old unique index only covered state = 'open': keep the open row when
-- there is one, otherwise the most recently notified, and resolve the rest before widening the index.
WITH ranked AS (
  SELECT id,
    row_number() OVER (
      PARTITION BY dedupe_key
      ORDER BY (state = 'open') DESC, last_notified_at DESC, created_at DESC, id ASC
    ) AS position
  FROM agent_alerts
  WHERE state <> 'resolved'
)
UPDATE agent_alerts
SET state = 'resolved', updated_at = now()
WHERE id IN (SELECT id FROM ranked WHERE position > 1);--> statement-breakpoint
CREATE UNIQUE INDEX "agent_alerts_open_dedupe_uniq" ON "agent_alerts" USING btree ("dedupe_key") WHERE "agent_alerts"."state" <> 'resolved';