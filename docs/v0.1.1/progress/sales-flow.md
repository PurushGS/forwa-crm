# sales-flow: F8 dispositions, F9 follow-ups, F10 lost reason, F11 consent/DND

Branch: feat/sales-flow · Worktree: ../crm-sales-flow · Port: 3304 · Updated: 2026-12-10 (paused by user; feature work complete)

## Done
- Server (commit 476b54c)
  - `src/server/modules/sales/fields.ts`: lead system fields + seeded options (dispositions, lost reasons).
  - `src/server/modules/sales/setup.ts`: `registerSystemFields("sales_flow","lead",…)` + upgrade step `sales_flow.migrate_follow_up_date`.
  - `src/server/modules/sales/record-hooks.ts` (hook `sales_flow.rules`, order 60): lost reason required on entering a `lost` stage (create + update, per-row reject → bulk rows fail individually); consent stamp (`consent_updated_at` read-only, auto-set when dnd / whatsapp_opt_in / email_opt_out change; `consent_source` defaults to the write source); legacy `follow_up_date` writes fill `next_follow_up_at`.
  - `src/server/modules/sales/activities.ts` `planActivity()`: call payload validation, disposition → record patch, call-back needs `nextFollowUpAt`, DND WhatsApp block / manager+ override. Called from `activities/service.ts addActivity` (small diff).
  - `src/server/modules/records/system-patch.ts` `applySystemPatch(tx, …)`: record patch inside the caller's transaction; runs hooks, emits `record.updated`, writes no "updated" audit row (the call activity is the audit). New file, no changes to createRecord/updateRecord/bulkWrite internals.
  - Filters: `due_today` / `overdue` ops in `records/filters.ts` (whitelisted in FILTER_OPS, valueless), `FilterContext {tz, now}`; `tz` query param via `http/list-params.ts` (list + export), `src/server/lib/tz.ts` (IANA day bounds, DST-safe, default Asia/Kolkata).
  - Field config gains `readOnly` and `deprecated` (TS type + zod); MCP `add_note` takes `payload`/`override`, `list_records` takes `tz`; OpenAPI documents both.
  - Seed uses the new fields (next_follow_up_at, lost_reason on lost leads, some DND, real dispositions).
- Tests (commit 38f1752): `tests/sales-flow.test.ts` (15 tests). Adjusted `tests/setup.test.ts` (steps `toContain`) and the lost fixture in `tests/filters.test.ts` (now needs a lost_reason).
- UI (commit f761e3b): `src/components/crm/sales/*` (log-call composer, lost-reason dialog, badges, helpers); record page header (DND badge, follow-up chip red when overdue, WhatsApp opt-in hint), timeline call rendering with disposition badge, list quick chips (Due today / Overdue / No follow-up / Untouched, `tz` = browser zone), DND badge in list rows, QuickActions `dnd` (WhatsApp disabled, call flagged), filter builder ops, details panel honours readOnly/deprecated, settings keeps the flags on edit.

## In progress
- Nothing. All F8–F11 work is committed; paused at the user's request after the final report.

## API changes (for CONTRACT "v0.1.1 additions")
- Lead system fields: `last_disposition` (select), `last_disposition_at` (datetime), `next_follow_up_at` (datetime), `lost_reason` (select), `lost_reason_note` (textarea), `dnd`, `whatsapp_opt_in`, `email_opt_out` (boolean), `consent_updated_at` (datetime, read-only), `consent_source` (text). `follow_up_date` is no longer in the template; existing workspaces keep it as "Follow-up Date (old)", `config.deprecated: true`, hidden.
- `FieldDef.config` may carry `readOnly` and `deprecated`.
- Filter ops `due_today`, `overdue` (no value; date/datetime fields only, else 400). Datetime: overdue = before now, due_today = now → end of today; date: < today / = today. List/export take `tz` (IANA, default `Asia/Kolkata`, unknown → 422).
- `POST …/activities`: `call` payload `{disposition, subDisposition?, durationSec?, notes?, nextFollowUpAt?}`; unknown disposition → 422 `fields.disposition`; `call_back_requested` without `nextFollowUpAt` → 422 `fields.nextFollowUpAt`; `dnd_requested` also sets `dnd: true`. Body falls back to `notes`. Top-level `override: true` (manager/admin) allows WhatsApp on a DND lead (else 422 `fields.dnd`; agents get 403); stored as `payload.dndOverride`.
- Moving into a `lost` stage without `lost_reason` (in the write or already on the record) → 422 `fields.lost_reason`; clearing the reason while Lost → 422.

## Next
1. (Optional) Expression index on `(object_id, (data->>'next_follow_up_at'))` for the follow-up chips at scale; needs a hand-edited `CREATE INDEX CONCURRENTLY` migration. Agent lists are already owner-scoped, so not urgent.
2. Workspace-level time zone setting (today: browser `tz`, server default Asia/Kolkata).
3. Agent home "My follow-ups" widget using the same ops.

## Decisions
- No migration: everything is metadata fields + hooks. `tz` is a request param, not a workspace column.
- `due_today` and `overdue` partition time (an earlier-today follow-up that was missed is overdue, not due today), which matches the red header chip.
- "Untouched" = no call logged yet (`last_disposition` empty). F7's first-touch timestamp can replace it after merge.
- follow_up_date → next_follow_up_at copies as 10:00 IST on that date; data migration writes no audit rows and keeps `updated_at`; the old field is relabelled "(old)", hidden, never deleted.
- "Manager+" for the DND override = permission `records.reassign` (admin, manager), so F2 custom roles inherit it.
- Consent fields are trusted to the hook: any write of `consent_updated_at` is ignored.

## Gotchas
- Run `pnpm db:upgrade` after pulling: the fields come from `sales/setup.ts`.
- `tests/query.test.ts › agent lists use records_owner_created_idx` can flake in the full suite (planner picks another index on tiny tables); it passes on its own.
- Hooks reject Lost rows without a reason everywhere, including CSV imports and seeds.
- The browser click-through left one dev lead (Karthik Verma, agent1) as Lost/price with DND on and a callback call; `pnpm db:seed` resets it.
- The Chrome extension's mouse clicks did not reach the page (debugger not attached); DOM clicks via javascript_tool worked.

## Verify
pnpm typecheck && pnpm lint && pnpm test && pnpm build   # last result: green, 18 files / 149 tests; curl smoke + browser click-through on 3304 OK
