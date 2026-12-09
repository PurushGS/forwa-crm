<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

## Project rules for agents

These rules apply to every agent and LLM working in this repo (Claude, Codex, opencode and others). Read `docs/HANDOFF.md` first for the current state, then `docs/CONTRACT.md` for the API and `docs/ARCHITECTURE.md` for the design.

**Layering**
- `src/server/modules/<domain>/` holds pure TypeScript business logic with no Next.js imports. Every public service function takes `actor: Actor` first and checks permissions with `assertCan`/`can` from `src/server/auth/policy.ts`.
- Route handlers in `src/app/api/**` stay thin: parse with zod, call the service, respond. Use `withApi` from `src/server/http/handler.ts`.
- When you add a route, also add it to `API_ROUTES` in `src/server/http/routes.ts` (a test enforces this) and to `src/server/http/openapi-admin.ts`.
- The MCP tools (`src/server/mcp/server.ts`) call the same services.
- The UI talks to the backend only through `src/lib/api-client.ts`, which calls `/api/v1`. Build UI from the primitives in `src/components/ui`.
- REST, MCP, webhooks, import and seed all write records through `src/server/modules/records/*`. Never write the `records` or `record_keys` tables anywhere else.

**Record hooks**
- Add feature logic on record writes as a `RecordHook` (`src/server/modules/records/hooks.ts`), registered with one import line in `records/hooks.registry.ts`. Don't edit the internals of `createRecord`, `updateRecord` or `bulkWrite`. If you truly must, keep the diff minimal and explain why in your progress file.
- Hooks are batch-first: run at most one query per batch, never one per row. They run inside the write transaction.
- Use `ctx.reject(row, err)` for per-row validation errors. Throwing rolls back the whole write.

**Schema and migrations**
- Edit `src/server/db/schema.ts`, then run `npx drizzle-kit generate --name <branch-slug>`. Never edit an existing migration. Use one migration per branch; the integrator renumbers them on merge.
- New system fields, and backfills for existing workspaces, go through `src/server/modules/setup/` (`registerSystemFields` / `registerUpgradeStep`, registered with one import line in `setup/registry.ts`). They must be idempotent; `pnpm db:upgrade` applies them.
- Big-table indexes (`records`, `activities`) need `CREATE INDEX CONCURRENTLY` in a hand-edited migration.
- Keep cross-instance state in Postgres (row locks or advisory locks). There is no Redis yet; see "Decisions" in `docs/HANDOFF.md`.

**Databases and environment**
- Each git worktree gets its own databases from `scripts/worktree-setup.sh <slug> <port>`.
- Never touch `forwa_crm`, `forwa_crm_test` or `forwa_crm_scale` from a worktree.
- Env files are read through `scripts/env.ts`. `.env.test.local` overrides the tracked `.env.test`.

**Tests and gates**
- Every feature needs service-level tests and at least one REST test in `tests/*.test.ts`. Use `setupWorkspace()` and `call()` from `tests/helpers.ts`; each test file gets a fresh workspace.
- Before finishing, run `pnpm typecheck && pnpm lint && pnpm test && pnpm build`. All four must be green.

**Progress and commits**
- Keep `docs/v0.1.1/progress/<slug>.md` current after every meaningful step (the format is in `docs/v0.1.1/progress/README.md`), so any LLM can resume.
- Make small, focused commits on your branch. Messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` (or your own model's attribution line).
- Commit only on your own branch, and stop any dev server you start.

**Style**
- Keep modules small. Add comments only where something is non-obvious. Match the surrounding code.

- **Never use `git stash`.** The stash stack is shared by every git worktree; parallel agents will pop each other's work (this happened in v0.1.1). Use a WIP commit on your own branch instead.
