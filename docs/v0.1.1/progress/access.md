# access: F1 team visibility, F2 roles as data, F3 locked views

Branch: feat/access · Worktree: ../crm-access · Port: 3301 · Updated: 2026-12-10 00:15

## Done
- Backend core (commit 184e89c): `roles` table + migration `drizzle/0005_access.sql`; `src/server/modules/roles/` (cache, CRUD, setup step `access.default_roles`); `src/server/modules/access/service.ts` (`recordAccess`, `recordAccessAll`, `ownerScope`, locked-view cache); `buildWhere(actor, obj, query, access)`; scope used by list/get/update/delete, export, bulk, search, tasks; `/api/v1/roles[/:key]`, `PATCH /api/v1/users/:id`, `GET /api/v1/views` (assigned views).

## In progress
- Tests (tests/access.test.ts).

## Next
1. Tests: scope own/team via REST list/get, search, export, MCP, tasks; locked views via REST/MCP/export; marketing export 403 then granted; role change applies without restart.
2. UI: Settings tabs Roles, Teams, Users; list page view picker + Save view (assign/lock); assigned views in sidebar; locked badge (uses `meta.locked`).
3. Seed: a team + team_lead user. Docs: CONTRACT additions.

## Decisions
- Actor carries `permissions`, `scope`, `teamId` (filled by `resolveActor` from the cached roles). Actors built in code (system, seed, tests) fall back to the built-in defaults in `policy.ts` `DEFAULT_ROLES`; `scopeOf()` looks the scope up from the cache when absent.
- `records.read_all` permission removed: visibility is the role's `recordScope` (own | team | all).
- Team scope = owner is me, or a member of my team, or of a team I lead. "Unassigned within team routing" is skipped (no team on records yet).
- Several locked views for one actor/object: OR between views, AND with scope. A locked view whose filters no longer compile denies (false).
- Reassign with a non-`all` scope is limited to owners inside that scope (team leads reassign within their team).
- The admin role's permissions/scope are immutable; built-in roles can't be deleted; a role in use can't be deleted.

## Gotchas
- NEVER use `git stash` in a worktree: the stash ref is shared across all worktrees. On 2026-12-10 00:07 access and capture stashed at the same time and each popped the other's. Access was restored from dangling commit 5acdb4f; capture's stash is dangling commit 23a084b (diff copy in the access agent's scratchpad).
- `pnpm typecheck` needs `npx next typegen` first in a fresh worktree (LayoutProps).

## Verify
pnpm typecheck && pnpm lint && pnpm test && pnpm build   # last result: typecheck+lint green; tests not yet re-run
