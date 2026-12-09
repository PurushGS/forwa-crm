# access: F1 team visibility, F2 roles as data, F3 locked views

Branch: feat/access · Worktree: ../crm-access · Port: 3301 · Updated: 2026-12-10 01:00

## Done
- Backend core (184e89c): `roles` table + migration `drizzle/0005_access.sql`; `src/server/modules/roles/` (cache, CRUD, `usersWithPermission`, setup step `access.default_roles`); `src/server/modules/access/service.ts` (`recordAccess`, `recordAccessAll`, `ownerScope`, `scopeOf`, `teamOf`, locked-view cache); `buildWhere(actor, obj, query, access)`; scope on list/get/update/delete, export, bulk, search, tasks, activities, MCP; `/api/v1/roles[/:key]`, `PATCH /api/v1/users/:id`, `GET /api/v1/views`.
- Tests + governance integration points (987cdea): `tests/access.test.ts` (20 tests); `audit.read` permission (admin default); team scope for user-less key actors via `Actor.teamId`.
- UI (1f8a3e5): Settings tabs Users / Teams / Roles (`src/components/crm/settings/people-settings.tsx`, `roles-settings.tsx`); list page view picker + Save view with assign/lock (`records/views-bar.tsx`), locked badge from `meta.locked`; "Assigned views" in the sidebar; API key role picker lists workspace roles. Seed adds `lead@forwa.dev` (team_lead) leading team North.
- Docs: CONTRACT "v0.1.1 additions (access …)".

## Next
- Nothing required. Optional: per-object scope (research suggests role × scope per object), "unassigned within team routing" for team scope once records carry a team, field masking (v0.2).

## Decisions
- Actor carries `permissions`, `scope`, `teamId` (filled by `resolveActor` from the cached roles; API keys get `teamId: null` until governance's `api_keys.team_id` is wired in). Actors built in code (system, seed, tests) fall back to `DEFAULT_ROLES` in `policy.ts`; `scopeOf()` reads the scope from the cache when absent. `permissionsFor(role)` is kept (built-in defaults) for existing callers.
- `records.read_all` removed: visibility is the role's `recordScope`.
- Team scope = owner is me, a member of my team, or of a team I lead (read live from users/teams). "Unassigned within team routing" skipped: records have no team.
- Several locked views for one actor/object: OR between views, AND with scope. A locked view whose filters no longer compile denies (`false`). System actors bypass locked views.
- Reassign with a non-`all` scope is limited to owners inside that scope (team leads reassign within their team), on PATCH, create and bulk.
- Admin role permissions/scope immutable; built-in roles can't be deleted; in-use roles can't be deleted; users can't change their own role.
- Caches (roles, locked views) are in-process with a 60s TTL like the metadata cache; edits invalidate locally, other instances catch up within the TTL.
- Creating a record outside your locked view is allowed (you then can't see it); locks are read filters, not write validators.

## Gotchas
- NEVER use `git stash` in a worktree: the stash ref is shared across all worktrees. On 2026-12-10 00:07 access and capture stashed at the same time and each popped the other's. Access was restored from dangling commit 5acdb4f; capture's stash is dangling commit 23a084b (`git stash apply 23a084b` in ../crm-capture).
- `pnpm typecheck` needs `npx next typegen` first in a fresh worktree (LayoutProps).
- Dev DB needs `pnpm db:migrate` before `pnpm db:seed` after pulling (migration 0005_access).
- `tests/setup.test.ts` now asserts `steps` contains `test.count` (other branches add steps too).

## Verify
pnpm typecheck && pnpm lint && pnpm test && pnpm build   # last result: green, 18 files / 154 tests; curl smoke on :3301 passed
