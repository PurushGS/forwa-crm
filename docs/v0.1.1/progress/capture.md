# capture: F12 UTM first/last touch, F13 re-enquiry, F14 phone search

Branch: feat/capture · Worktree: ../crm-capture · Port: 3305 · Updated: 2026-12-10 01:00 (paused by user; all work committed, nothing in progress)

## Done
- Migration `drizzle/0009_capture.sql`: `records.search_digits` + `records_search_digits_trgm` (GIN trigram, partial `where search_digits is not null`). Commit dba3937.
- `RecordHook.mapInput` phase (`records/hooks.ts`, called at the top of `normalizeData` in `records/values.ts`) so input aliases work on every write path.
- `src/server/modules/capture/attribution.ts` (field keys + alias normalizer), `record-hooks.ts` (hook `capture.attribution`), `setup.ts` (lead system fields + `capture.backfill_search_digits` upgrade step).
- F14: `buildSearchDigits` (values.ts), written next to `search_text` in service.ts/bulk.ts; `phoneSearchDigits` + `searchCondition` in filters.ts.
- `re_enquiry` activity type, `record.re_enquired` event type (schema.ts).
- tests/capture.test.ts (24 tests). Commits 0ffa2b1, and the fix for leftover outbound deliveries.
- UI (commit af02055): `src/components/crm/capture.tsx` (ReEnquiryBadge, captureLocked), badge in `records/data-table.tsx` rows and `record/record-page.tsx` header, `re_enquiry` timeline entry (`record/timeline.tsx`), read-only counters / first_* in `record/details-panel.tsx`, import auto-map aliases in `imports/mapping.ts`, `src/lib/types.ts`.
- OpenAPI: top-level `webhooks["record.re_enquired"]`, phone note on `/search`. CONTRACT.md "v0.1.1 additions (capture)" documents the mapping.
- Bench `scripts/qa/capture-bench.ts`: 10k import 2.6–3.1 s (3.3–3.9k rows/s); 10k re-import (10k re-enquiries) 2.8–3.0 s (3.4–3.6k rows/s); 10k re_enquiry activities, 50 notifications (5 owners × 10 batches).
- Curl smoke on 3305 passed (PUT aliases, webhook single + array re-enquiry, PATCH no-count, agent notifications, 5 phone formats, list q, openapi webhooks).

## In progress
- Nothing.

## Next
1. (Optional) Server-side import auto-mapping (`imports/service.ts resolveMapping`) has no utm_medium/content/term/landing_page aliases; the UI wizard does. API imports without a mapping must map those headers to last_* explicitly.
2. (Optional) MCP tool descriptions could mention re-enquiry semantics on `upsert_record` / `bulk_upsert`.

## Decisions
- **Core touched (minimal):** `hooks.ts` gained an optional sync `mapInput(obj, input)` phase. Aliases such as `utmSource` / `utm: {source}` are stripped (webhook/import) or rejected (REST) by `normalizeData` before any hook could see them, so a raw-input phase was the only way to accept them "in the hook" without changing every caller. `service.ts` / `bulk.ts` write `search_digits` next to `search_text` (4 lines).
- Re-enquiry = `ctx.upsert && source !== "seed"` (REST PUT, bulk upsert, webhook, import, MCP upsert). PATCH has `upsert = false`, so UI edits never count.
- `enquiry_count` / `last_enquiry_at` are read-only: the hook restores them on every non-re-enquiry update (even for admins). Missing `enquiry_count` (pre-F13 leads) counts as 1; no data backfill.
- first_* is restored from the current row on every update unless a manager/admin (`records.reassign`) PATCHes that key. Empty first_* is filled from the previous last_*, then the legacy `utm_source`/`utm_campaign`, then this write's last_*.
- Notifications go to the owner even if the owner is the actor (the customer enquired, not the actor). One per owner per hook batch (bulkWrite batch = 1000 rows).
- Phone search: query of digits + `+ - ( ) . space`, 6+ digits → last 10 digits matched as `search_digits like '%<d>;%'`, ORed with the normal `search_text` match so numeric text still matches.
- Migrator runs in one transaction, so `CREATE INDEX CONCURRENTLY` can't be in the migration; it uses `IF NOT EXISTS` and the SQL comment shows the CONCURRENTLY statement to run first on big DBs.

## Gotchas
- **Never use `git stash` in a worktree:** the stash is shared by all worktrees. On 2026-12-10 00:07 a concurrent stash swapped work between feat/access and feat/capture. **Nothing was lost:** capture's stash (dangling 23a084b) was re-applied, and `git diff 23a084b HEAD` on its files is empty. Access's stash is dangling 5acdb4f; its worktree had already recovered. Make WIP commits instead.
- Run `pnpm db:upgrade` after pulling: fields come from `capture/setup.ts`; the backfill fills search_digits for old rows.
- `pnpm typecheck` needs `npx next typegen` once in a fresh worktree (LayoutProps).

## Verify
pnpm typecheck && pnpm lint && pnpm test && pnpm build   # last result: green, 18 files / 157 tests
