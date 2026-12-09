# Progress files

Each workstream keeps exactly one file here, `<slug>.md` (access, governance, routing, sales-flow, capture). It is the resume point for whoever continues the work, whether that is you after a context reset, another agent, or another LLM. Update it after every meaningful step and commit it with the code it describes.

## Format

```markdown
# <slug>: <features, e.g. F6 round-robin, F7 first-touch>

Branch: feat/<slug> · Worktree: ../crm-<slug> · Port: 33xx · Updated: <YYYY-MM-DD HH:MM>

## Done
- F6 service + hook (`src/server/modules/routing/…`), tests in tests/routing.test.ts. Commit abc1234.

## In progress
- F7 TAT: activity listener written, REST field not exposed yet.

## Next
1. Expose `first_touch_at` in the record API + OpenAPI.
2. UI: availability toggle in the sidebar.

## Decisions
- Why something was done the way it was, if it isn't obvious from the code.

## Gotchas
- Traps a resumer would hit, for example: "run `pnpm db:upgrade` after pulling, the new fields come from setup.ts".

## Verify
pnpm typecheck && pnpm lint && pnpm test && pnpm build   # last result: green, 152 tests
```

Rules:
- Keep it short and current. Rewrite sections as things change, and don't let it grow into a log.
- **Next** is an ordered to-do that someone could start on without asking questions.
- Record commit hashes for finished items.
- Name the exact files, endpoints and test files.
