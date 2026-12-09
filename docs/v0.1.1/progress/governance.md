# governance: F4 export audit, F5 AI-actor API keys

Branch: feat/governance · Worktree: ../crm-governance · Port: 3302 · Updated: 2026-12-10

## Done
- Schema + migration `drizzle/0006_governance.sql` (journal tag `0006_governance`, snapshot `meta/0006_snapshot.json`; drizzle idx 5): `export_logs`, `api_key_usage`, `api_keys.team_id`, `api_keys.write_budget_per_hour`; `API_KEY_KINDS`, `EXPORT_STATUSES` in `schema.ts`. Commit 87662b5.
- F4 export audit (`src/server/modules/audit/service.ts`, `src/server/modules/exports/service.ts`): a row is inserted after the export is authorized and its query validated, and finalized from the stream's close (`completed`), `cancel()` (`cancelled`) or a pull error (`failed`), with `row_count` (rows pulled) and `bytes`. Over 10,000 rows (`exportAuditConfig.largeExportRows`) notifies every active admin via `notify()` (`type: "export.large"`). Commit 08d1182.
- Audit REST (admin, gated on `users.manage`): `GET /api/v1/audit/exports?limit=&before=` and bonus `GET /api/v1/audit?limit=` (exports + API key created/revoked, built from existing tables, no extra writes).
- F5 API keys (`src/server/modules/apikeys/service.ts`): `kind`, `teamId`, `writeBudgetPerHour` on create/list; new `PATCH /api/v1/api-keys/:id` (name, teamId, writeBudgetPerHour). ai_agent keys default to 1,000 writes/hour and can't be unlimited.
- Actor gains `kind` (`src/server/auth/actor.ts`); ai_agent keys are labelled `AI · <name>` (`apiKeyActorLabel`). Activities expose `apiKeyId` and `actorKind` (joined from `api_keys`).
- Write budget (`src/server/modules/apikeys/budget.ts`, hook `apikeys/record-hooks.ts`, order 1000): counted per key per clock hour in `api_key_usage` inside the write tx; over budget → 429 `rate_limited` with a clear message, `Retry-After`, details `{budget, used, requested}`. Also counted in `deleteRecord` and `addActivity` (one line each).
- MCP (`src/server/mcp/server.ts`): every tool result carries a second text block `{"performedBy": {...}}` and `_meta.performedBy`; new `whoami` tool; server instructions name the actor.
- UI: Settings → Audit tab (`settings/audit-settings.tsx`); API keys kind picker, badge, team scope, budget (`settings/api-keys-settings.tsx`); AI actor rendered with a Bot icon in the timeline (`record/timeline.tsx`); Developer page explains ai_agent keys for MCP. Commit 7bca405.
- Tests: `tests/governance.test.ts` (7 tests). Commit d1827d5.

## Next
1. After the access (A) merge: enforce `api_keys.team_id` in A's `buildWhere` / team scope (pass the key's team on the Actor from `resolveActor`, `ResolvedApiKey.teamId` is already loaded).
2. After A: replace the `users.manage` gate in `audit/service.ts` with a dedicated permission if A adds one (e.g. `audit.read`), and pick large-export notification recipients by permission instead of `role = 'admin'` (TODO in `finishExportLog`).
3. Add role changes to `GET /api/v1/audit` once roles are data (A).
4. Optional: prune `api_key_usage` rows older than a day (one row per key per hour; small).

## Decisions
- Budget is in Postgres (row-locked upsert in the write tx), not the in-process limiter, so it holds across instances and rolled-back writes don't count. Keys without a budget never touch the table.
- MCP `performedBy` is an extra content block plus `_meta`, so `content[0]` stays the unchanged JSON result for existing clients.
- `export_logs.row_count` counts rows pulled from the cursor and sent; on cancel it's the rows sent before the client stopped (multiples of the 1,000-row batch).
- Migration is named `0006_governance` per the plan (A owns 0005); the integrator renumbers.

## Gotchas
- `tests/query.test.ts` "scale benchmark" plan tests were flaky on this worktree's test DB before any change (planner stats); unrelated to governance.
- Fresh worktree: run `npx next typegen` (or `pnpm build`) once before `pnpm typecheck`, else `LayoutProps` is missing.

## Verify
pnpm typecheck && pnpm lint && pnpm test && pnpm build   # last result: green, 18 files / 141 tests (7 new)
Smoke on :3302 (pnpm start): ai_agent key create → REST create labelled "AI · Smoke Claude" (actorKind ai_agent) → MCP add_note returns performedBy → 3rd write 429 with Retry-After → export logged (2,001 rows, completed) → /audit/exports 200 admin, 403 manager. Server stopped.
Build prints the known prerender-bailout noise; /api/v1/audit and /api/v1/audit/exports now join that list (dynamic routes, exit 0).
