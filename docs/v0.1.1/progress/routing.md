# routing: F6 round-robin + availability, F7 first-touch / TAT

Branch: feat/routing · Worktree: ../crm-routing · Port: 3303 · Updated: 2026-12-10

## Done
- Migration `drizzle/0007_routing.sql` (journal idx 5, tag `0007_routing`): `routing_rules` table (PK object_id) and `fields.read_only`. Commit ea55220.
- F6 service `src/server/modules/routing/service.ts` (get/put rule, `setAvailability`, `assignOwners` with the row-locked cursor), hook `routing/record-hooks.ts` (`routing.round_robin`, order 50), routes `GET|PUT /api/v1/objects/:object/routing`, `PATCH /api/v1/me/availability`; `/me` returns `user.available`.
- F7 `routing/setup.ts` (lead system fields first_touch_at, first_response_seconds, last_activity_at, all read-only), `routing/first-touch.ts` (`recordInteraction`) called from `activities/service.ts#addActivity` in the same tx, via `records/system.ts` (system-flagged update: no hooks, no `updated` activity, no event).
- `FieldDef.readOnly` (metadata service, `systemFieldInputSchema` for registerSystemFields; enforced in `normalizeData`).
- Tests `tests/routing.test.ts` (11). Commit 89bd4c5.
- UI: availability toggle + status dot in the sidebar user menu; Settings → "Lead routing" tab (`settings/routing-settings.tsx`); "Untouched" chip (`records/quick-filters.tsx`); record header "First response: 12m" / "Untouched" (`record/first-response.tsx`); `assigned` in the timeline; read-only fields not editable in details panel / create form.

## Next
1. MCP: optional `set_availability` tool (routing already applies to MCP creates).
2. Admin view of other users' availability (today only self-service).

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
- The perf test inserts 40k leads then deletes them; old test workspaces piling up in `forwa_crm_test_routing` can make `tests/query.test.ts` plan assertions flaky (reset: `delete from workspaces` in the routing test DB).

## Verify
pnpm typecheck && pnpm lint && pnpm test && pnpm build
