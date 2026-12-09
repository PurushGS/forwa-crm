-- F14 phone search. The column is nullable with no default, so adding it is metadata-only.
-- Hand-edited: the drizzle migrator runs inside one transaction, where CREATE INDEX CONCURRENTLY is not
-- allowed. On a large production `records` table, create the index first, outside a transaction:
--   CREATE INDEX CONCURRENTLY IF NOT EXISTS "records_search_digits_trgm" ON "records" USING gin ("search_digits" gin_trgm_ops) WHERE search_digits is not null;
-- and this migration's IF NOT EXISTS then skips it. Existing rows are filled by `pnpm db:upgrade`
-- (upgrade step capture.backfill_search_digits, 5k rows per batch).
ALTER TABLE "records" ADD COLUMN IF NOT EXISTS "search_digits" text;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "records_search_digits_trgm" ON "records" USING gin ("search_digits" gin_trgm_ops) WHERE search_digits is not null;
