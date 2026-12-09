# v0.1.1 — Research-recommended features (build plan)

Source: `docs/research/indian-crm-research.md` (features with verdict "v0.1"). Status at start: see the "our v0.1" column in the research report.
All of these are **free** (no paid third-party service). Paid integrations (cloud telephony, WhatsApp BSP, payment gateway) are v0.2.

| # | Feature | Status before | Workstream / branch |
|---|---|---|---|
| F1 | Teams + team-scope visibility (own / team / all) | gap | `feat/access` (A) |
| F2 | Custom roles as data (per workspace) with permission sets; seeded with today's 4 + team_lead, ops, finance, leadership (read-only) | gap | `feat/access` (A) |
| F3 | Manager-assigned **locked views**: a view assigned to roles/teams acts as a mandatory filter (server-enforced in record service, REST, MCP, export) | gap | `feat/access` (A) |
| F4 | Export control: permission `records.export` granted only to admin/manager by default + export audit log (who, when, filters, row count) | partial | `feat/governance` (B) |
| F5 | AI-actor identity: API keys have `kind: "user" \| "ai_agent" \| "integration"`; MCP writes are attributed as AI actor in timeline; per-key role + optional team scope | partial | `feat/governance` (B) |
| F6 | Round-robin auto-assignment per team, agent availability toggle (check-in/out), fallback owner; applies to UI create, REST, webhook, import (when no owner given) | gap | `feat/routing` (C) |
| F7 | First-touch timestamp + response TAT (first outbound call/WhatsApp/email/note by owner after creation) | gap | `feat/routing` (C) |
| F8 | Call disposition codes (Connected, RNR, Busy, Switched off, Call back, Wrong number, Not interested…) on "Log call", with optional sub-disposition; last disposition stored on the record | gap | `feat/sales-flow` (D) |
| F9 | Next follow-up date + built-in "Due today" / "Overdue" / "No follow-up" quick filters (agent home) | partial | `feat/sales-flow` (D) |
| F10 | Mandatory lost reason when stage moves to a `lost` category stage | gap | `feat/sales-flow` (D) |
| F11 | Consent / opt-out / DND fields with timestamp + source; DND blocks WhatsApp quick action and is shown prominently | gap | `feat/sales-flow` (D) |
| F12 | Source & UTM attribution: first-touch and last-touch (source, medium, campaign, content, term, landing page) — first never overwritten | partial | `feat/capture` (E) |
| F13 | Re-enquiry detection: when an upsert/webhook/import hits an existing lead, increment `enquiry_count`, log a "re-enquiry" activity, notify owner (in-app notification) | partial | `feat/capture` (E) |
| F14 | Global search in any phone format (`91-98…`, `098…`, `+91 98…`, last 10 digits) + email | partial | `feat/capture` (E) |
| — | Tap-to-call / WhatsApp links | built | — |
| — | Idempotency keys + rate limits | built | — |

## Rules for every workstream
1. Work only in your git worktree/branch. Commit small, focused commits with clear messages ending in `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
2. Plug into the **record hooks** (`src/server/modules/records/hooks.ts`) instead of editing the core of `createRecord/updateRecord/bulk`. If you must touch core, keep the diff minimal.
3. Schema changes: edit `schema.ts` and generate a migration named `NNNN_<branch>` — the integrator renumbers on merge. Never edit an existing migration.
4. New system fields for the `lead` object go through `src/server/modules/setup/` (default schema) **and** an idempotent upgrade step so existing workspaces get them.
5. Own databases: `forwa_crm_<slug>` and `forwa_crm_test_<slug>` (slug = branch suffix). Copy `.env.local` from the main checkout and point it at yours; same for `.env.test`. Never touch `forwa_crm`, `forwa_crm_test`, `forwa_crm_scale`.
6. Dev server port: A 3301, B 3302, C 3303, D 3304, E 3305. Stop it when done.
7. Every feature: service-level tests + at least one REST test; MCP tool updated if the feature is agent-relevant; UI wired. `pnpm typecheck && pnpm lint && pnpm test && pnpm build` green before you finish.
8. Keep `docs/v0.1.1/progress/<slug>.md` updated after every meaningful step (done / in progress / next / gotchas) so ANY LLM can resume.

## Decisions
- **2026-12-09 — Redis deferred (user decision).** No Redis in v0.1.1. Lead data is not cached (Postgres + indexes serve lists in 1–4 ms at 3M rows). Cross-instance coordination stays in Postgres for now:
  - F6 round-robin MUST be correct with multiple app instances: pick the next agent with a row-locked counter (`select … for update` on a per-team assignment-state row) or `pg_advisory_xact_lock`, inside the record write transaction. No in-memory counters.
  - Rate limits and the metadata cache stay in-process; keep them behind their existing module interfaces so a Redis (Upstash) implementation can drop in later without touching callers.
  - Revisit when: >1 production instance under sustained load, real-time notifications/presence, or the background import queue (v0.2).
