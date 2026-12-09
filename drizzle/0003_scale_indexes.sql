DROP INDEX "records_owner_idx";--> statement-breakpoint
DROP INDEX "activities_record_idx";--> statement-breakpoint
DROP INDEX "inbound_events_wh_idx";--> statement-breakpoint
DROP INDEX "records_list_idx";--> statement-breakpoint
CREATE INDEX "records_owner_created_idx" ON "records" USING btree ("object_id","owner_id","created_at" DESC NULLS FIRST) WHERE deleted_at is null;--> statement-breakpoint
CREATE INDEX "records_stage_created_idx" ON "records" USING btree ("object_id",("data"->>'stage'),"created_at" DESC NULLS FIRST) WHERE deleted_at is null;--> statement-breakpoint
CREATE INDEX "records_search_prefix_idx" ON "records" USING btree ("workspace_id",left("search_text", 64) text_pattern_ops) WHERE deleted_at is null;--> statement-breakpoint
CREATE INDEX "activities_record_idx" ON "activities" USING btree ("record_id","created_at" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "inbound_events_wh_idx" ON "inbound_events" USING btree ("webhook_id","created_at" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "records_list_idx" ON "records" USING btree ("workspace_id","object_id","created_at" DESC NULLS FIRST,"id" DESC NULLS FIRST) WHERE deleted_at is null;