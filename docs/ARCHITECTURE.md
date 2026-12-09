# Forwa CRM — Architecture

> Status: Phase 1. Companion docs: [CONTRACT.md](./CONTRACT.md) (API + ownership), [ROADMAP.md](./ROADMAP.md), [MOONSHOT.md](./MOONSHOT.md), [ARCH-REVIEW.md](./ARCH-REVIEW.md).

## 1. System overview

One deployable Next.js app (UI + API + MCP) on top of a single Postgres database, with one background worker. Every entry point (UI, REST, MCP, webhooks, imports) goes through the **same module services**, so a rule written once applies everywhere.

```mermaid
flowchart LR
  subgraph Clients
    UI[Sales / Marketing UI<br/>Next.js App Router]
    REST[REST API v1<br/>Bearer API key]
    MCP[MCP server /api/mcp<br/>AI agents, Claude, Codex]
    HOOK[Inbound webhooks<br/>/api/hooks/:token<br/>landing pages, ads, Apps Script]
    IMP[CSV / Google Sheets import]
  end

  subgraph App["Next.js app (stateless, horizontally scalable)"]
    HTTP[http layer<br/>actor resolution, zod, AppError→JSON]
    MCPS[mcp layer<br/>tool → service mapping]
    subgraph Modules["src/server/modules (pure TS, no Next imports)"]
      META[metadata<br/>objects + fields]
      REC[records<br/>validation, filters, dedupe]
      ACT[activities<br/>timeline + audit]
      TSK[tasks]
      VW[views]
      INT[integrations<br/>api keys, webhooks]
      IO[imports / exports]
    end
    POL[auth/policy RBAC]
  end

  PG[(Postgres<br/>records jsonb + GIN<br/>record_keys dedupe<br/>webhook_deliveries outbox)]
  W[Worker<br/>pnpm worker]
  OUT[Customer endpoints<br/>outbound webhooks]

  UI -->|/api/v1 via api-client| HTTP
  REST --> HTTP
  MCP --> MCPS
  HOOK --> HTTP
  IMP --> HTTP
  HTTP --> Modules
  MCPS --> Modules
  Modules --> POL
  Modules -->|single transaction:<br/>change + activity + outbox row| PG
  W -->|poll due deliveries<br/>FOR UPDATE SKIP LOCKED| PG
  W -->|HMAC-signed POST, retries w/ backoff| OUT
```

**Layering rule:** `app/api/**` and `mcp/**` are thin adapters (parse → call service → serialize). Services take an `Actor` as the first argument and never import Next.js. This keeps the domain logic testable without HTTP and lets us add transports later (gRPC, queue consumers, a mobile BFF) at zero cost.

## 2. Data model: metadata-driven records

Superleap, Attio and Salesforce all let admins add record types and fields at runtime. That is non-negotiable for a team migrating off Google Sheets, where every team adds columns weekly. Options considered:

| Approach | Flexibility | Query perf | Ops cost | Verdict |
|---|---|---|---|---|
| Per-object physical tables (DDL at runtime) | High | Best | Runtime migrations, locks, drift, hard multi-tenancy | ✗ |
| EAV (`record_id, field_id, value`) | High | Poor: N joins per row, no composite indexes | Painful filtering & export | ✗ |
| **Typed field metadata + `records.data jsonb`** | High | Good with GIN + expression indexes | One table, plain migrations | **✓ chosen** |

How it fits together (`src/server/db/schema.ts`):

- `objects` holds record types (lead, opportunity, payment, cohort, plus anything an admin creates).
- `fields` holds the typed field definitions (`text … stage, user, relation`). These drive validation, UI rendering, CSV mapping, the OpenAPI schema and the MCP tool docs, all from one source.
- `records.data jsonb` stores values keyed by field key. Hot, universal attributes are real columns: `owner_id`, `created_at`, `updated_at`, `deleted_at`, `source` and `search_text`.
- `record_keys (object_id, field_key, value)` is the primary key. It enforces **database-level dedupe** for fields marked `isUnique`, such as email and phone after normalisation (lower-case email, E.164 phone). Upserts from imports, webhooks, REST and MCP all resolve through this table, so two concurrent webhooks for the same phone cannot create two leads.
- `activities` is an append-only timeline that doubles as the audit trail. Every create, update, stage change, owner change, note, call and webhook event lands here with the actor.

**Indexes already in place:** `records_list_idx (workspace_id, object_id, created_at desc) WHERE deleted_at IS NULL` serves default list pages. `records_data_gin` (jsonb_path_ops) serves `data @> {...}` equality filters. `records_search_trgm` (pg_trgm) serves fuzzy search. `records_owner_idx` serves agent-scoped lists. `activities_record_idx` serves timelines, `webhook_deliveries_due_idx` serves worker polling and `tasks_assignee_idx` serves "my tasks".

**Escape hatch for hot fields.** When a single field dominates filters or sorts (for example `stage` or `follow_up_date` on 5M+ leads), promote it without changing the API in one of two ways:
1. Add an expression index: `CREATE INDEX CONCURRENTLY ON records ((data->>'stage')) WHERE object_id = '<lead>'`, a partial index per object.
2. Or add a generated column: `stage text GENERATED ALWAYS AS (data->>'stage') STORED` plus a btree index.

The filter compiler already emits `data->>'key'`, so Postgres picks these up automatically. Range and sort filters on numbers and dates need a cast-matching expression index, such as `((data->>'deal_value')::numeric)`.

## 2a. Foundations that are expensive to change (decide now, even in v0.1)

v0.1 is deliberately lean on features and uncompromising on these. Each line is the standing decision; [ARCH-REVIEW.md](./ARCH-REVIEW.md) tracks where the code diverges.

| Foundation | Decision |
|---|---|
| **IDs** | UUIDv7, generated in the app, for high-volume tables (records, activities, events, deliveries). Time-ordered, so B-tree inserts are append-like. |
| **Record service boundary** | A single `records` service is the only writer of `records`, `record_keys` and record activities. Every transport calls it. It accepts an optional `tx` (unit of work) so callers such as the webhook receiver can compose atomic operations. |
| **Dedupe keys** | Canonical normalisation happens *before* keying: email lower-case and trimmed; phone in **E.164 via libphonenumber, default region IN**. `record_keys` is the only uniqueness authority, and every insert into it checks `RETURNING` (never a silent `ON CONFLICT DO NOTHING`). |
| **Events** | An append-only `events` log is written in the same transaction as the change. Consumers (webhooks, workflows, search, analytics, AI) read it through their own cursors. `webhook_deliveries` is a consumer, not the source of truth. |
| **Concurrency** | `records.version` provides optimistic locking (ETag / `If-Match`). |
| **Idempotency** | `Idempotency-Key` is honoured on all POSTs and inbound webhooks, with 24h retention. |
| **Pagination** | Keyset cursors are the contract. Offset pages exist only as UI sugar; totals are capped or opt-in. |
| **API versioning** | `/api/v1` is additive-only. Breaking changes go to `/api/v2`, with a 6-month overlap and `Deprecation` / `Sunset` headers. Event payloads carry `"version": 1`. |
| **Tenancy** | `workspace_id` on every tenant row. Identity is split into `users` + `memberships(workspace_id, role)`. RLS is defence in depth later. |
| **Actor attribution** | `Actor` carries `userId` and/or `apiKeyId` and `via`. Activities store `actor_type` and `actor_ref`, so the audit trail survives renames. |
| **Schema changes at runtime** | Metadata carries a `schema_version`, and every instance's cache keys on it. Toggling `isUnique` triggers a backfill job. Deleting a field archives it rather than destroying data. |
| **Migrations** | Versioned drizzle SQL migrations run in CI, never on boot. Changes are expand → backfill → contract. Indexes on big tables use `CREATE INDEX CONCURRENTLY` (a hand-edited migration). |
| **Async work** | Anything that can exceed ~30s (imports, exports, backfills, fan-out) is a job with a checkpoint and heartbeat, executed by workers. HTTP only enqueues it. |

## 3. Multi-tenancy

- Every tenant-owned table carries `workspace_id`, and every service query filters by `actor.workspaceId`. Child tables (`record_keys`, `inbound_events`, `webhook_deliveries`) are reached only through a tenant-scoped parent.
- Today there is a shared schema and shared database, which is right for one org up to roughly 100 tenants.
- Hardening path: (a) Postgres Row-Level Security with `SET app.workspace_id` per transaction as defence in depth; (b) large tenants get a dedicated database through a `workspace → connection` router. The service layer already passes the actor everywhere, so the router is a one-file change.

## 4. Authentication and RBAC

- **UI** uses an HS256 JWT session cookie (`crm_session`, httpOnly, SameSite=Lax, 7 days).
- **API and MCP** use `Authorization: Bearer crm_<prefix>_<secret>`. Only `sha256(key)` is stored, the prefix is shown for identification, keys are revocable, and `last_used_at` is tracked. Each key has a role, so integrations get least privilege; a marketing ingestion key cannot delete.
- **Inbound webhooks** authenticate by a 192-bit unguessable URL token that can be rotated per endpoint.
- **RBAC** is a single matrix in `auth/policy.ts`:

| Permission | admin | manager | marketing | agent |
|---|---|---|---|---|
| read all records | ✓ | ✓ | ✓ | own only |
| write | ✓ | ✓ | ✓ | own only |
| delete | ✓ | ✓ | – | – |
| import / export | ✓ | ✓ | ✓ | – |
| reassign owner | ✓ | ✓ | – | – |
| schema / users / integrations | ✓ | – | – | – |

Next steps: SSO (Google Workspace OIDC, since GrowthSchool runs on Google), teams/territories (`team_id` on users and records, with managers seeing their team), field-level permissions (hide `deal_value` from agents), and a 2FA requirement for admins.

## 5. Consistency: the transactional outbox

A record mutation, its activity row(s) and one `webhook_deliveries` row per matching subscription are written in **one database transaction**. The worker then:
1. Claims due rows with `SELECT … WHERE status='pending' AND next_attempt_at <= now() ORDER BY next_attempt_at LIMIT 100 FOR UPDATE SKIP LOCKED`. This is safe with N workers.
2. POSTs with `X-CRM-Event`, `X-CRM-Timestamp` and `X-CRM-Signature = HMAC_SHA256(secret, ts + "." + body)`, plus an `X-CRM-Delivery` id that receivers use for idempotency.
3. Retries with exponential backoff (30s × 2ⁿ, capped at 6h, 8 attempts), then marks the row `failed`. Admins can replay from the UI.

The result is no lost events and no ghost events (events for rolled-back changes). Delivery is at-least-once, and receivers dedupe on the delivery id.

## 6. Scaling plan

Phase 1 sizing target: **5M records, 50M activities, 200 concurrent agents, 1M-row imports and 1M-row exports**, on a single primary of about 4 vCPU and 16 GB.

| Concern | Now | When it hurts | Next step |
|---|---|---|---|
| **Bulk import** | Streamed CSV parse (papaparse) in **1,000-row batches**: one `record_keys` lookup and multi-row INSERT/UPDATE per batch, plus a progress row in `import_jobs` | Roughly 30k rows/s is the ceiling of a single request; very large files hit request timeouts | Upload the file to object storage (S3 / Vercel Blob), then a queue job processes chunks in parallel; use `COPY` into a staging table and merge |
| **Export** | postgres.js `cursor(1000)` streams CSV to the response, with constant memory | Exports above about 5 minutes, or users closing the tab | Async export job writes the CSV to object storage and emails or notifies a signed URL |
| **Connections** | postgres.js pool, `DB_POOL_MAX=20` per instance | More than about 10 app instances or serverless fan-out | **PgBouncer in transaction mode** (or Neon's pooler); keep the pool at 5–10 per instance |
| **Reads** | Primary only | Dashboards and reports competing with writes | Read replica for `stats`, `dashboard`, exports and reports; route by a service-level `readOnly` flag |
| **activities** | Single table | More than about 50M rows, or slow vacuum | **Range-partition by month** on `created_at`; detach and archive partitions older than 24 months to cold storage |
| **Webhooks worker** | `pnpm worker` polls the outbox, plus an in-process flush | More than about 200 deliveries/s, or isolation needs | Relay outbox rows into **Vercel Queues** (if on Vercel) or **SQS** (if on AWS); per-subscription concurrency limits and circuit breakers |
| **Search** | pg_trgm GIN on `search_text` | About **10M records** or fuzzy queries above 200ms p95 | Ship CDC (outbox) into **Typesense** (simple, cheap) or OpenSearch; keep Postgres as source of truth |
| **Files** (recordings, receipts, KYC) | None | Phase 2 | Private object storage with signed URLs; only metadata in Postgres |
| **Hot jsonb filters** | GIN containment | Range or sort on a big object | Expression index or generated column (see §2) |

API rate limits are token buckets keyed by API key or session: 600 req/min for normal endpoints, 60 req/min for bulk, and 6,000 events/min per inbound webhook token. Phase 1 can run in-memory per instance; for production, move to Redis (Upstash) or the Vercel Firewall.

## 7. Security and compliance

- **Secrets:** passwords use scrypt (N=16384, 64-byte key, per-user salt). API keys are stored as SHA-256 hashes. Webhook secrets are stored for signing and shown once. `SESSION_SECRET` must be at least 32 characters, validated in `env.ts`.
- **Transport:** HTTPS only, HSTS, `secure` cookies in production. Outbound webhooks get an **SSRF guard** that blocks private, loopback and link-local IPs after DNS resolution and refuses redirects to them.
- **Input:** zod at every boundary. Field values are validated against the field type. The filter compiler allow-lists field keys from metadata and parameterises every value, so field keys never reach SQL as raw strings.
- **Audit:** `activities` records who changed what, with the old and new value per field. Add `audit_log` for non-record admin actions (key created, user role changed, export run) as a Phase 1.5 item, because exports of PII must be auditable.
- **PII and India's DPDP Act 2023**, which applies because GrowthSchool processes Indian learners' personal data:
  - **Consent and purpose.** Store `consent_source`, `consent_at` and `purposes[]` per lead, captured from forms and webhooks. Marketing sends must check purpose = `marketing`.
  - **Data principal rights.** Provide an access/export endpoint and an **erasure** flow (hard-delete or anonymise the record plus its activities, tasks and record_keys, and propagate a `record.erased` webhook to processors). Rights requests have a 30-day SLA.
  - **Retention.** Each object gets a retention policy; a job anonymises leads that have been inactive past the window.
  - **Breach readiness.** Keep audit logs and access logs, and notify the Data Protection Board and affected users within the rules' timelines.
  - **Data residency.** Host in `ap-south-1` (Mumbai). Sign DPAs with processors (WhatsApp BSPs, telephony vendors).
  - **Minimise exposure.** Agents see only their own records (already the case), mask phone numbers for agents when the dialer is integrated (click-to-call without revealing the number), and require a permission for exports.
  - **TRAI / DND** for calling and SMS: scrub against NCPR before outbound campaigns (Phase 2).

## 8. Observability

- **Logs:** structured JSON per request with `requestId`, `workspaceId`, `actor.via`, route, status and duration. Never log `data` payloads, which contain PII.
- **Metrics:** request rate, error rate and p95 per route; import rows/s; export rows/s; outbox lag (`now() - min(next_attempt_at) where pending`); delivery success rate per subscription; DB pool saturation. On Vercel, use Custom Metrics `metric()`; elsewhere, OpenTelemetry to Grafana.
- **Tracing:** OpenTelemetry (`@vercel/otel`) spans around service calls and SQL.
- **Alerts:** outbox lag above 5 minutes; inbound webhook failure rate above 5%; 5xx rate above 1%; import job stuck in `running` for more than 30 minutes.
- **Admin UI:** inbound event log, delivery log with replay, and import job history with row errors. These already exist as tables.

## 9. Deployment

**Recommendation: Vercel (Mumbai `bom1` functions) + Neon Postgres (`aws-ap-south-1`) + Vercel Queues for the worker.**
- Fastest path for a Next.js app, with preview deployments per PR for sales-ops sign-off, managed TLS, the firewall and rate limiting.
- Neon provides a built-in pooler (PgBouncer), branching for safe migration dry-runs, read replicas and PITR, and supports `pg_trgm`.
- The worker runs as a Vercel Queues consumer, or as a scheduled function every minute that drains the outbox.
- Large imports and exports go to **Vercel Blob** (private) with client-side direct uploads, which avoids the 4.5 MB function body limit.

**Alternative: AWS ECS Fargate + RDS Postgres + SQS**, in ap-south-1. Choose it if (a) the company already has AWS credits or a security team that mandates a VPC, or (b) you need long-lived processes such as a telephony media bridge in Phase 2. The same Docker image runs `next start` and `pnpm worker`.

Either way: run migrations as a separate CI step, never on boot, and use `CREATE INDEX CONCURRENTLY` for any index added to `records` or `activities`.
