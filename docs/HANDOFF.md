# Handoff: v0.1.1 build (read this first)

Any LLM or person can pick up from here. Keep this file current: update it whenever a wave or a merge lands. The plan is `docs/v0.1.1/FEATURES.md`; the rules every agent follows are in `AGENTS.md` under "Project rules for agents".

## Current state (2026-12-09)

- **Wave 0, the shared foundation: DONE on `main`.** All gates green (typecheck, lint, 17 test files / 134 tests, build).
  - Record hooks: `src/server/modules/records/hooks.ts` and `hooks.registry.ts`.
  - Shared schema (migration `0004_shared_foundation`): `teams`, `users.team_id`, `users.available`, `users.available_changed_at`, `notifications`, `api_keys.kind`, `assignment_state`.
  - Teams CRUD: `/api/v1/teams[/:id]`.
  - Notifications: `GET /api/v1/notifications?unread=1`, `POST /api/v1/notifications/read`, and `notify(tx, workspaceId, items)`, plus the bell in the sidebar header.
  - Default-schema upgrades: `src/server/modules/setup/` with `pnpm db:upgrade`.
  - Per-worktree databases: `scripts/env.ts` and `scripts/worktree-setup.sh`.
- **Feature workstreams A–E:** not started. Each one's status lives in `docs/v0.1.1/progress/<slug>.md`.

## Decisions

- **2026-12-09: Redis deferred (user decision).** There is no Redis in v0.1.1, and cross-instance coordination stays in Postgres.
  - **F6 round-robin** must be correct across app instances. Lock the team's `assignment_state` row (`select … for update`) inside the record write transaction, in a `beforeCreate` hook. No in-memory counters.
  - **Rate limits** (`src/server/http/rate-limit.ts`) and the **metadata cache** (`src/server/modules/metadata/service.ts`) stay in-process, behind their current interfaces. Don't call their internals from features, so a Redis (Upstash) implementation can drop in later.
  - **Revisit when:** more than one production instance runs under sustained load, we add real-time notifications or presence (the bell polls every 30s for now), or the background import queue lands (v0.2).
- **Test env override uses `.env.test.local`.** `.env.test` is tracked in git, so worktrees put their `DATABASE_URL` in the gitignored `.env.test.local`. Scripts and vitest read that file first.

## How to run (main checkout)

```bash
pnpm install
pnpm db:migrate        # .env.local → forwa_crm
pnpm db:upgrade        # add missing system fields / run upgrade steps on every workspace (idempotent)
pnpm db:seed           # wipes + reseeds the "forwa" workspace (admin@forwa.dev / password123)
pnpm dev -p 3000       # or: pnpm build && pnpm start -p 3000
pnpm worker            # outbound webhook delivery
```

Verify the build (exactly what CI and every agent run):

```bash
pnpm typecheck && pnpm lint && pnpm test && pnpm build
```

Tests migrate the test database themselves through `tests/global-setup.ts`. Never touch `forwa_crm_scale`.

## Workstreams

| Slug | Branch | Worktree | DBs | Port | Features |
|---|---|---|---|---|---|
| access | `feat/access` | `../crm-access` | `forwa_crm_access`, `forwa_crm_test_access` | 3301 | F1 team visibility, F2 custom roles, F3 locked views |
| governance | `feat/governance` | `../crm-governance` | `…_governance` | 3302 | F4 export permission + audit, F5 AI-actor API keys |
| routing | `feat/routing` | `../crm-routing` | `…_routing` | 3303 | F6 round-robin + availability, F7 first-touch / TAT |
| sales-flow | `feat/sales-flow` | `../crm-sales-flow` | `…_sales_flow` | 3304 | F8 dispositions, F9 follow-ups, F10 lost reason, F11 consent/DND |
| capture | `feat/capture` | `../crm-capture` | `…_capture` | 3305 | F12 UTM first/last touch, F13 re-enquiry, F14 phone search |

Start a workstream from the main checkout:

```bash
git worktree add ../crm-<slug> -b feat/<slug> main
cd ../crm-<slug> && scripts/worktree-setup.sh <slug> <port>
# creates both DBs, writes .env.local + .env.test.local, installs, migrates both, seeds dev
```

Tear down after the merge: run `scripts/worktree-setup.sh <slug> --drop` inside the worktree, then `git worktree remove ../crm-<slug>`.

### Resuming a workstream

1. `cd ../crm-<slug>`, then `git log --oneline main..HEAD` to see what is committed.
2. Read `docs/v0.1.1/progress/<slug>.md`. Its **Next** list is the to-do and **Gotchas** holds the traps. If the file is missing, start one from `docs/v0.1.1/progress/README.md`.
3. If `.env.local` or the DBs are missing, re-run `scripts/worktree-setup.sh <slug> <port>`. It is idempotent and reseeds the dev DB.
4. Run the four gates before you add anything new, so you know the starting state.

## Where features plug in

- **Record writes:** add a `RecordHook` in your module (for example `src/server/modules/routing/record-hooks.ts`) and add one import line to `src/server/modules/records/hooks.registry.ts`.
  ```ts
  registerRecordHook({
    name: "routing.round_robin", objects: ["lead"], order: 50,
    beforeCreate(ctx, rows) {},   // ctx: { actor, obj, tx, source, upsert, reject(row, err) }; rows: { index, data, ownerId, requestedOwnerId }[]
    beforeUpdate(ctx, rows) {},   // rows: { index, id, current:{data,ownerId}, patch, data, ownerId, requestedOwnerId }[]
    afterWrite(ctx, { created, updated }) { return { activities: [], events: [] }; }, // rows: { id, data, ownerId, before, changes }
  });
  ```
  Hooks are batch-first: one call per phase per write, so a 1,000-row import makes one call per phase, not 1,000. Run one query per batch, never one per row. Hooks run for UI, REST, MCP, webhooks, CSV/Sheets import and seed.
- **System fields and backfills:** put `registerSystemFields(feature, "lead", [...])` and `registerUpgradeStep({ name, run(tx, workspaceId) })` in your module's `setup.ts`, and add one import line to `src/server/modules/setup/registry.ts`. New workspaces get them from `provisionWorkspace`; existing ones get them from `pnpm db:upgrade`.
- **Notifications:** call `notify(tx, workspaceId, [{ userId, type: "<feature>.<what>", title, body?, recordId? }])` from `src/server/modules/notifications/service.ts`, passing the transaction you are in.
- **Teams:** read `users.team_id` and `teams`, using `listTeams(actor)` or a direct query in your service. Teams CRUD already exists, so extend it rather than adding a second one.

## Merge order (integrator)

Merge in the order **A access → B governance → C routing → D sales-flow → E capture**.

- A changes the RBAC and visibility core (`policy.ts`, `buildWhere`) that B's per-key role and team scope build on.
- C, D and E are mostly hooks and fields, and they conflict only in the registry files.

For each branch:

1. `git merge --no-ff feat/<slug>`.
2. **Migrations:** each branch has one `NNNN_<slug>.sql` and its own journal and snapshot entries. Keep the SQL, renumber it to the next free number, drop the branch's journal and snapshot changes, and regenerate them. Then check that `npx drizzle-kit generate` reports no changes.
3. **Expected conflicts:** registry import lines, `API_ROUTES` (`src/server/http/routes.ts`), `ACTIVITY_TYPES` / `EVENT_TYPES` in `schema.ts`, `openapi-admin.ts` and `src/lib/api-client.ts`. All are additive, so keep both sides.
4. Run `pnpm db:migrate && pnpm db:upgrade && pnpm db:seed`, then the four gates. Fix any problems before merging the next branch.
5. Update this file and the CONTRACT "v0.1.1 additions" section.

## Known noise

- `pnpm build` prints `[api] unhandled error … needs to bail out of prerendering` for GET routes that read headers (`/me`, `/imports`, `/search`, `/openapi.json`, `/notifications`). This predates v0.1.1. The routes are dynamic (`ƒ`) and the build exits 0. The fix is for `withApi` to rethrow Next's prerender-bailout errors instead of logging them. That fix isn't done yet, so don't treat these lines as a regression.

## ⏸ PAUSED — 2026-12-10 (user request)
| Workstream | Branch / worktree | State at pause |
|---|---|---|
| A access | `feat/access` · `../crm-access` | **Done**, all gates green (154 tests). Ready to merge. |
| B governance | `feat/governance` · `../crm-governance` | **Done**, all gates green (141 tests). Ready to merge. |
| C routing | `feat/routing` · `../crm-routing` | **Built, not fully verified** (WIP `b47e4c5`). Typecheck + lint green, 11 routing tests green; full suite 143/145 — 2 `tests/query.test.ts` plan assertions fail (pass alone; suspected planner stats after the 40k-row perf test). Remaining: settle that, `pnpm build`, `pnpm db:upgrade`, curl smoke on 3303. See `docs/v0.1.1/progress/routing.md` there. |
| D sales-flow | `feat/sales-flow` · `../crm-sales-flow` | **Done**, all gates green (149 tests); no migration (metadata fields + hooks + upgrade step). Ready to merge. After merge: switch the "Untouched" chip to C's `first_touch_at`. |
| E capture | `feat/capture` · `../crm-capture` | **Done**, all gates green (157 tests); finished before the pause. Nothing lost in the stash incident (backup `23a084b`). Ready to merge. |

**To resume (any LLM):** finish C, D, E from their progress files (each in its own worktree, own DBs `forwa_crm_<slug>`, ports 3303–3305; never `git stash`). Then merge into `main` in order A → B → C → D → E, renumbering migrations, and run the gates + Codex e2e (`docs/qa/`). Integration follow-ups: set `teamId: key.teamId` in `resolveActor` (B↔A), switch audit endpoints to `audit.read` and large-export recipients to `usersWithPermission` (B↔A), and port any `buildWhere`/`records.read_all` callers in C/D/E to A's `recordAccess`/`scopeOf`.

**Merge watch-outs found at pause:**
- *Three different "read-only field" mechanisms:* C added a `fields.read_only` column (`FieldDef.readOnly`), D added `config.readOnly` / `config.deprecated`, E marks its counters read-only via hooks. Unify on ONE (recommend C's column, migrate D's config flag into it) during merge.
- *Two system-update helpers:* C `records/system.ts` (skips hooks/audit/events) vs D `records/system-patch.ts` (runs hooks, emits `record.updated`, no audit row). Keep both semantics but under one module with an explicit option.
- *Both C and D edit `activities/service.ts` `addActivity`* (C: first-touch/TAT; D: dispositions + DND block). Compose, don't pick one.
- *D's "Untouched" chip* should switch to C's `first_touch_at is empty`.
- *Flaky `tests/query.test.ts` plan checks* were seen in B, D and C — run `analyze records` in the test before the EXPLAIN assertions.
