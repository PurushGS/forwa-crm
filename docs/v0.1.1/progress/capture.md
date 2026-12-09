# capture: F12 UTM first/last touch, F13 re-enquiry, F14 phone search

Branch: feat/capture · Worktree: ../crm-capture · Port: 3305 · Updated: 2026-12-10 00:20

## Done
- Migration `drizzle/0009_capture.sql`: `records.search_digits` + `records_search_digits_trgm` (GIN trigram, partial `where search_digits is not null`). Commit dba3937.
- `RecordHook.mapInput` phase (`records/hooks.ts`, called at the top of `normalizeData` in `records/values.ts`) so input aliases work on every write path.
- `src/server/modules/capture/attribution.ts` (field keys + alias normalizer), `record-hooks.ts` (hook `capture.attribution`), `setup.ts` (lead system fields + `capture.backfill_search_digits` upgrade step).
- F14: `buildSearchDigits` (values.ts), written next to `search_text` in service.ts/bulk.ts; `phoneSearchDigits` + `searchCondition` in filters.ts.
- `re_enquiry` activity type, `record.re_enquired` event type (schema.ts).
- tests/capture.test.ts (22 tests).

## In progress
- UI badge + timeline rendering, client types, OpenAPI/event docs.

## Next
1. UI: "Re-enquired ×N" badge on list rows and record header; render `re_enquiry` in timeline; add `re_enquiry` / `record.re_enquired` to `src/lib/types.ts`.
2. Import auto-map aliases (UI `imports/mapping.ts`) for utm_medium/content/term/landing_page.
3. Benchmark 10k import + 10k re-import; curl smoke on 3305; gates.

## Decisions
- **Core touched (minimal):** `hooks.ts` gained an optional sync `mapInput(obj, input)` phase. Aliases such as `utmSource` / `utm: {source}` are stripped (webhook/import) or rejected (REST) by `normalizeData` before any hook could see them, so a raw-input phase was the only way to accept them "in the hook" without changing every caller. `service.ts` / `bulk.ts` write `search_digits` next to `search_text` (4 lines).
- Re-enquiry = `ctx.upsert && source !== "seed"` (REST PUT, bulk upsert, webhook, import, MCP upsert). PATCH has `upsert = false`, so UI edits never count.
- `enquiry_count` / `last_enquiry_at` are read-only: the hook restores them on every non-re-enquiry update (even for admins). Missing `enquiry_count` (pre-F13 leads) counts as 1; no data backfill.
- first_* is restored from the current row on every update unless a manager/admin (`records.reassign`) PATCHes that key. Empty first_* is filled from the previous last_*, then the legacy `utm_source`/`utm_campaign`, then this write's last_*.
- Notifications go to the owner even if the owner is the actor (the customer enquired, not the actor). One per owner per hook batch (bulkWrite batch = 1000 rows).
- Phone search: query of digits + `+ - ( ) . space`, 6+ digits → last 10 digits matched as `search_digits like '%<d>;%'`, ORed with the normal `search_text` match so numeric text still matches.
- Migrator runs in one transaction, so `CREATE INDEX CONCURRENTLY` can't be in the migration; it uses `IF NOT EXISTS` and the SQL comment shows the CONCURRENTLY statement to run first on big DBs.

## Gotchas
- **Never use `git stash` in a worktree:** the stash is shared by all worktrees. A concurrent stash from another agent swapped work between feat/access and feat/capture once (recovered from the dangling commits).
- Run `pnpm db:upgrade` after pulling: fields come from `capture/setup.ts`; the backfill fills search_digits for old rows.
- `pnpm typecheck` needs `npx next typegen` once in a fresh worktree (LayoutProps).

## Verify
pnpm typecheck && pnpm lint && pnpm test && pnpm build   # last result: capture tests green (22); full gates pending
