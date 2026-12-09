# routing: F6 round-robin + availability, F7 first-touch / TAT

Branch: feat/routing · Worktree: ../crm-routing · Port: 3303 · Updated: 2026-12-10

## Done
- Migration `drizzle/0007_routing.sql` (journal idx 5, tag `0007_routing`): `routing_rules` table (PK object_id) and `fields.read_only`. Commit ea55220.
- F6 service `src/server/modules/routing/service.ts` (get/put rule, `setAvailability`, `assignOwners` with the row-locked cursor), hook `routing/record-hooks.ts` (`routing.round_robin`, order 50), routes `GET|PUT /api/v1/objects/:object/routing`, `PATCH /api/v1/me/availability`; `/me` returns `user.available`.
- F7 `routing/setup.ts` (lead system fields first_touch_at, first_response_seconds, last_activity_at, all read-only), `routing/first-touch.ts` (`recordInteraction`) called from `activities/service.ts#addActivity` in the same tx, via `records/system.ts` (system-flagged update: no hooks, no `updated` activity, no event).
- `FieldDef.readOnly` (metadata service, `systemFieldInputSchema` for registerSystemFields; enforced in `normalizeData`).
- Tests `tests/routing.test.ts` (11). Commit 89bd4c5. UI + docs commit d501284.
- Perf (10k-lead CSV import, best of 2): routing off ~1.5–2.0s, on ~1.9–2.1s (+4–28% across runs; the extra 10k `assigned` activity rows dominate).
- UI: availability toggle + status dot in the sidebar user menu; Settings → "Lead routing" tab (`settings/routing-settings.tsx`); "Untouched" chip (`records/quick-filters.tsx`); record header "First response: 12m" / "Untouched" (`record/first-response.tsx`); `assigned` in the timeline; read-only fields not editable in details panel / create form.

## In progress (paused by the user 2026-12-10)
- Gates: typecheck + lint green. `pnpm test`: routing.test.ts 11/11 green; every other file passes on its own. In the full suite `tests/query.test.ts` fails 2 plan assertions ("default order reads records_list_idx", "agent lists use records_owner_created_idx"). It passes when run alone on this branch. On main's code against the same DB, the full suite also passed query.test (its only failure was routes.test, because this branch's route folders were on disk). Not yet proven whether this is a planner-stats flake (I had emptied the test DB with `delete from workspaces` + `vacuum analyze`) or something about this branch.
- `pnpm build`, curl smoke test on 3303: not run yet.

## Next
1. Diagnose the query.test plan failure: run `pnpm test` twice more on this branch. If it still fails, bisect by disabling the routing hook import in `records/hooks.registry.ts`, or the perf test in `tests/routing.test.ts` (40k rows inserted, then deleted, which may skew stats for later runs; consider gating it behind `ROUTING_PERF=1`).
2. `pnpm build`, then `pnpm db:upgrade` on the dev DB (adds F7 fields), `pnpm dev -p 3303`, curl smoke (`GET/PUT /api/v1/objects/lead/routing`, `PATCH /api/v1/me/availability`, create a lead, log a call, check first_touch_at), then stop the server.
3. Check that `git diff --stat main..HEAD` holds only routing files.
4. Optional: an MCP `set_availability` tool; an admin view of other users' availability.

## Decisions
- `assignment_state` is per team (wave-0 schema), so two objects routed to the same team share one rotation.
- Lock: `insert … on conflict (team_id) do update … returning last_user_id` row-locks the cursor until commit; a 1,000-row batch is assigned in memory under that one lock, cursor written once. Concurrent creates for the team serialise on it (also held for the rest of a bulk batch).
- Only rows whose `requestedOwnerId === undefined` route; explicit `null` means "unassigned" and is honoured. Actors without `records.reassign` never route (defaultOwner already forces them).
- Sources: actor.via `session` → `ui`, `import:*` → `import`; `seed`/system never route.
- First touch counts call/whatsapp/email/meeting, not notes (internal, never reach the customer). Only the owner's activity counts (anyone's while the record is unowned). `last_activity_at` updates on every manual activity, notes included, by anyone. `last_activity_at` is read-only too.
- Read-only input: 422 in `reject` mode (REST/MCP/UI), dropped in `strip` mode (imports/webhooks) so CSV round-trips work.
- Core touches (minimal): `WrittenRecord.index` added (hooks.ts) and filled in `createRecord` / `bulk.insertMany`, so afterWrite can match rows routed in beforeCreate.

## Gotchas
- Run `pnpm db:upgrade` after migrating: the F7 fields come from `routing/setup.ts`.
- `npx next typegen` is needed before `pnpm typecheck` in a fresh worktree (LayoutProps).
- Never use `git stash` (it is shared across worktrees). To compare with main I used `git checkout 9a41852 -- src tests` and then `git checkout HEAD -- src tests`.
- The perf test inserts 40k leads then deletes them; old test workspaces piling up in `forwa_crm_test_routing` can make `tests/query.test.ts` plan assertions flaky (reset: `delete from workspaces` in the routing test DB).

## Verify
pnpm typecheck && pnpm lint && pnpm test && pnpm build
