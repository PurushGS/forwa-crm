# Architecture Review: v0.1 backend

Scope: `src/server/**` and `src/app/api/**` as of the first backend landing. The review focuses on **foundations that are expensive to change later**: data model, tenancy, record service boundaries, outbox and events, API contract, auth and RBAC, idempotency, migrations. It also flags anything that blocks scaling to **about 10M records and 100+ agents**.

Severity: **High** = fix before v0.1 ships or before external integrations depend on it. **Medium** = fix in v0.2, cheap now and costly later. **Low** = hygiene.

## What is already right (keep it)
- **Layering is clean.** No route under `src/app/api/**` imports `db` or drizzle. Routes are thin `withApi` adapters, and MCP (`src/server/mcp/server.ts`) calls the same services. One record service serves REST, MCP, webhooks and import.
- **The filter compiler is safe.** Field keys are matched against metadata (`filters.ts:29-34`) and every value is parameterised. Equality uses `@>` and hits the GIN index (`filters.ts:98`).
- **Exports stream** through a server-side cursor (`exports/service.ts:43`). **Bulk writes** are set-based: one key lookup, one multi-row insert, one `jsonb_to_recordset` update (`records/bulk.ts`).
- **The delivery worker** claims rows with `FOR UPDATE SKIP LOCKED` plus a lease (`webhooks/dispatcher.ts:18-31`), so it scales horizontally.
- **The MCP endpoint is stateless** per request (`app/api/mcp/route.ts`), so it needs no sticky sessions.
- **API keys are stored as SHA-256 hashes**, and the plaintext is shown once (`apikeys/service.ts:31-42`).

---

## High

### H1. The outbox is not transactional for create and update
`records/service.ts:165-166` and `:213-219`. `createRecord` and `updateRecord` commit, *then* call `enqueueEvents(db, …)`. A crash, deploy or connection error between the two loses the event permanently: the record exists but subscribers never hear about it. That breaks the core guarantee the architecture promises (ARCHITECTURE §5). `deleteRecord` (`:232`) and `bulkWrite` (`bulk.ts:100`) do it correctly.

**Fix:** build the response record inside the transaction (`insert … returning` plus an owner lookup on `tx`, or `reload(tx, …)`) and call `enqueueEvents(tx, …)` before commit. Add a test that rolls back after the insert and asserts zero deliveries.

### H2. Events fan out to subscriptions at write time; there is no event log
`events/outbox.ts:15-31`. Every write reads `webhook_subscriptions` and inserts one `webhook_deliveries` row per matching subscription, **inside the user's transaction**. Consequences:
- A 1M-row import with 3 subscriptions writes 3M delivery rows inside the import transactions.
- A subscription created later can never replay history.
- Phase-2 consumers (workflows, search indexing, analytics, AI) have nothing to subscribe to.

This is the most expensive thing to retrofit.

**Fix (now):** add an append-only `events` table with `(id uuidv7, workspace_id, type, object_key, record_id, payload jsonb, created_at)`, range-partitioned by month. The write path inserts **one row per event**. A dispatcher reads events with a per-consumer cursor (`event_consumers(name, last_event_id)`) and fans out to `webhook_deliveries` asynchronously. Webhooks, the workflow engine, the search indexer and a queue relay (Vercel Queues or SQS) all become consumers. Replay becomes "reset a cursor".

### H3. Dedupe can be silently bypassed under concurrency in bulk writes
`records/bulk.ts:137-140` (creates) and `:212-218` (updates) insert into `record_keys … ON CONFLICT DO NOTHING` without checking what was skipped.
- **Creates:** if a concurrent webhook or import claimed the same email between `findByKeys` (`:85`) and the insert, the new record is created **without its key**. The result is a duplicate lead that dedupe will never see again.
- **Updates:** a key that now collides with another record is dropped silently, so the record loses its dedupe key.

This is exactly the "two concurrent webhooks for one phone" case.

**Fix:** add `RETURNING (field_key, value, record_id)` and diff against what was expected. For a create whose key was taken, either retry that row as an update to the winner (upsert mode), or roll the row back and report `conflict` per index. For an update, report the per-row conflict as `claimKeys` already does for single writes. Add a concurrency test: 20 parallel `PUT` upserts on the same phone must produce exactly 1 record.

### H4. Phone normalisation is not canonical, and it is baked into dedupe keys
`records/values.ts:13-17` keeps the digits plus an optional `+`. So `98765 43210`, `+91 98765 43210`, `919876543210` and `091-9876543210` produce **four different keys**. Superleap exports phones as `91-XXXXXXXXXX` while forms send `+91…` or bare 10 digits, so the Sheets/Superleap migration would create massive duplicates. Changing normalisation later means re-keying every `record_keys` row and merging duplicates already created.

**Fix (before the first production import):** use `libphonenumber-js` with a workspace default region (`IN`) and store and key in E.164 (`+919876543210`). Keep the raw input in the activity payload. Write a one-off `scripts/rekey.ts` for the future.

### H5. Every list call runs `count(*)` and OFFSET pagination
`records/service.ts:79-85`. `select count(*) … where <filters>` runs on every page, in parallel with the page query. At 10M leads, the count with filters scans the full match set (seconds), and `OFFSET 50000` reads and discards 50k rows. With 100+ agents polling lists, this alone saturates the primary. It is also a **public API contract** (`meta.total`, `page`), so it must change before external integrators depend on it.

**Fix:**
- Add **keyset pagination**: `?cursor=` holding the encoded `(sort_value, id)` and returning `meta.nextCursor`. Keep `page` only for the UI's first ~20 pages.
- Return `total` as a **capped count** (`select count(*) from (select 1 … limit 10001)`, reported as `10000+`) or omit it unless `?withTotal=1`.

### H6. Search falls back to a sequential scan for short terms
`records/filters.ts:142-143` and `search/service.ts:13-22` use `search_text ILIKE '%term%'`. pg_trgm can only use the GIN index for terms of **3 or more characters**. `search/service.ts:14` allows 2-character queries, and `buildWhere` allows 1-character ones, both of which scan all 10M rows. `order by updated_at desc limit 20` (`search:21`) also forces sorting the full match set for common terms like "kumar".

**Fix:**
- Require at least 3 characters for the contains path.
- For digit-only or email-like input, do a **prefix lookup on `record_keys`** (add a `(object_id, value text_pattern_ops)` index). Phone-prefix search is the most common agent action.
- Cap candidate rows (`limit 200` inner query, then sort).
- Plan the move to Typesense, fed by the H2 event log.

### H7. Imports run inside the HTTP request
`app/api/v1/objects/[object]/import/route.ts` (`maxDuration = 300`) and `imports/service.ts:76-146`.
- A 1M-row file at about 5–10k rows/s is right at the limit.
- A closed tab, deploy or timeout leaves the job **stuck in `running`** with a partial import and no resume.
- Multipart uploads above 4.5 MB cannot reach a Vercel function at all.

**Fix (the contract is already compatible, since it returns an `ImportJob`):**
1. Upload the file to object storage (direct client upload).
2. `POST /import` creates the job and returns **202**.
3. The worker streams from storage and checkpoints `last_row` on `import_jobs` after each batch, so a crashed job resumes.
4. A watchdog marks jobs with no heartbeat for more than 5 minutes as `failed`.

Keep the synchronous path for files under about 10k rows.

### H8. The metadata cache is per-process, with a 60-second TTL
`metadata/service.ts:35-45`. With more than one instance, after an admin adds a field (or marks one unique) the other instances serve the old schema for up to 60 seconds. Writes with the new field are rejected (`unknown: "reject"`), and new unique constraints are not enforced. This gets worse as the fleet grows.

**Fix:** add `workspaces.schema_version int`, bumped in the same transaction as any object or field change. The cache key becomes `(workspaceId, version)`, and each request does a cheap PK lookup of the version. Alternatively, use `LISTEN/NOTIFY` with Redis pub/sub as a fallback.

### H9. Turning `isUnique` on or off does not backfill or remove `record_keys`
`metadata/service.ts:198-207`. Marking an existing field unique leaves all existing records without keys, so dedupe is silently partial and existing duplicates go unreported.

**Fix:** turning it **on** runs a backfill job that inserts keys and collects collisions into a duplicates report. The flag only becomes active after a clean backfill, or you allow it with a "merge duplicates" task list. Turning it **off** deletes that field's keys.

---

## Medium

**M1. The agent list index is wrong for the access pattern.** `schema.ts` defines `records_owner_idx (object_id, owner_id)`, which has no `created_at` and no `deleted_at` predicate. Every agent list (the most frequent query once 100+ agents are working) ends in a sort over all of that agent's rows.
- Fix: `CREATE INDEX CONCURRENTLY records_owner_list_idx ON records (workspace_id, object_id, owner_id, created_at desc, id desc) WHERE deleted_at IS NULL`.

**M2. Some foreign keys have no index.**
- `webhook_deliveries.subscription_id` affects `listDeliveries` (`outbound.ts:68`) and cascade deletes.
- `tasks.record_id` affects record-page task lists and cascades.
- `views.object_id`.
- Fix: add an index on each.

**M3. Some filters cannot use an index.**
- `in` / `nin` on data fields compare `data->>key` as text (`filters.ts:105-108`), so GIN cannot be used.
- Sorting by `lower(data->>key)` (`filters.ts:153`) is unindexed.
- Fix: compile `in` to `(r.data @> $1 OR r.data @> $2 …)`, which becomes a bitmap OR over GIN. Document the per-object expression-index escape hatch (ARCHITECTURE §2), and expose it as an admin "index this field" action that runs `CREATE INDEX CONCURRENTLY … WHERE object_id = …`.

**M4. Single-record inbound webhooks are neither atomic nor idempotent.** `webhooks/inbound.ts:128-137` runs the upsert, the `webhook` activity and the `inbound_events` insert as three separate transactions. If a provider (Meta Lead Ads, Zapier) retries a payload that has no unique field, a duplicate record is created.
- Fix: accept `Idempotency-Key` or `X-Request-Id`. Otherwise, hash the payload and store it on `inbound_events` with `unique(webhook_id, idem_key)` and a 24h window.
- Let record services accept an optional `tx` (a unit-of-work parameter) so the receiver can make all three writes atomic. This boundary change is cheap now.

**M5. REST writes have no idempotency keys.** `POST /records` and `/records/bulk` cannot be safely retried on objects without unique fields.
- Fix: add an `idempotency_keys(workspace_id, key, request_hash, response jsonb, expires_at)` table, honoured by `withApi` for POST. It is part of the public API surface, so add it before v1 GA.

**M6. Records have no optimistic concurrency control.** `records/service.ts:182-199` is last-write-wins per field. Two agents editing the same lead's stage or follow-up date silently clobber each other, and integrations cannot do safe read-modify-write.
- Fix: add `records.version int not null default 1` now (cheap), bump it on every write, return it as an `ETag`, and honour `If-Match` on PATCH (412 on mismatch). Bulk and MCP can pass `expectedVersion`.

**M7. Exports hold connections from the shared pool.** `exports/service.ts:43`: each streaming export pins one of the 20 pooled connections (`DB_POOL_MAX`) for minutes, so 5–10 concurrent large exports starve the API.
- Fix: use a separate small export pool (max 3), pointed at a read replica when one exists. Make exports async above about 500k rows (write to storage, then notify).

**M8. Rate limiting is per-instance and partial.** `http/rate-limit.ts` uses in-memory buckets that multiply with the instance count. Session traffic and MCP via session are not limited.
- Fix: a Redis (Upstash) sliding window keyed by API key, session user and webhook token, or Vercel Firewall rate-limit rules. Add per-workspace quotas for bulk endpoints.

**M9. Outbound webhooks are an SSRF risk.** `webhooks/outbound.ts:12` accepts any `http(s)` URL, including `localhost`, `169.254.169.254` (cloud metadata) and RFC1918 ranges, and the `fetch` in `dispatcher.ts:40` follows redirects.
- Fix: require https in production, resolve DNS and block private, loopback and link-local addresses, use `redirect: "manual"`, and re-check on every delivery (DNS rebinding).

**M10. The API-key actor cannot be attributed.** `http/actor.ts:26` sets `userId: null` and no key id. The audit trail stores only the label "API key: X", and renaming or deleting the key breaks attribution. An `agent`-role key can never see any record (`buildWhere` → `false`), yet it creates ownerless records.
- Fix: add `actor.apiKeyId`, and add `activities.actor_type` / `actor_ref` columns (cheap now, a painful backfill later). Optionally bind keys to a user (act-as) so agent-scoped keys work.

**M11. Random UUID v4 primary keys on hot tables.** `schema.ts:15` (`defaultRandom()`) is used for `records`, `activities`, `webhook_deliveries` and `inbound_events`. Random inserts fragment B-trees and bloat indexes at 10M records / 50M activities.
- Fix: generate **UUIDv7** (time-ordered) in the application. The column type stays the same, so no migration is needed. Do it before data volume arrives.

**M12. There is no retention or partitioning for high-volume tables.** `activities`, `webhook_deliveries` (full payloads, which include PII) and `inbound_events` (raw payloads with PII) grow without bound.
- Fix: partition `activities` and the H2 `events` table by month. Run a retention job (delivered deliveries over 30 days and inbound events over 90 days are deleted or have their payload nulled). This is also needed for DPDP storage limitation.

**M13. User identity is global, but membership should be per workspace.** `schema.ts` `users_email_uq` makes email globally unique and puts `role` on `users`. A person cannot belong to two workspaces (agency, franchise, or a sandbox workspace), and SSO mapping becomes awkward.
- Fix: before a second tenant exists, split into `users` (identity) and `memberships(user_id, workspace_id, role, active)`. `Actor` already abstracts this, so only `users/service.ts` and `http/actor.ts` change.

---

## Low
- **L1.** `deleteField` hard-deletes the definition (`metadata/service.ts:215`) but leaves the values in `records.data` and the field's `record_keys`. Re-adding the same key resurrects stale data. Prefer `fields.archived_at` with a purge job.
- **L2.** `errorResponse` maps *any* `SyntaxError` to "Malformed JSON body" (`http/handler.ts:30`), which hides genuine bugs. Throw a dedicated error from `readJson` instead.
- **L3.** Sessions are stateless 7-day JWTs. Deactivation and role changes apply immediately because `loadSessionUser` runs per request (good), but "sign out everywhere" and forced logout after a password change are impossible. Add `users.session_epoch` to the JWT claims.
- **L4.** `bulk.ts:180` tells agents that a matching record "belongs to another owner", which leaks that a lead exists. That is fine internally, but make it a policy decision (some teams want the "already claimed by X" behaviour).
- **L5.** The API version lives only in the path. Add an `X-CRM-Version` response header and a published deprecation policy now; adding a version header later is free, but agreeing a policy after integrators exist is not.

## Suggested order
1. Before v0.1 ships: **H1, H3, H4, M11**. These are small diffs that protect data integrity and dedupe forever.
2. Before external integrations or API GA: **H5, M5, M6, M10, L5**, which are API contract changes.
3. Before scale (more than 1M records, more than 1 instance): **H2, H6, H7, H8, H9, M1–M4, M7, M8, M9, M12, M13**.
