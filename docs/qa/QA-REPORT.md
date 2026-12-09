# Forwa CRM v0.1 — QA Report

December 9, 2026 · production build (`pnpm build` + `pnpm start -p 3200`, `CRM_ALLOW_PRIVATE_WEBHOOKS=1`) · dev DB `forwa_crm`

Process: **Codex did the testing pass** (it ran: `codex exec` 0.174.0, workspace-write sandbox with network, exit 0; see [CODEX-REPORT.md](CODEX-REPORT.md)). **Claude reviewed it**: re-ran every Codex bug, probed gaps with its own black-box repros ([scripts/qa/claude-repros.ts](../../scripts/qa/claude-repros.ts)), and did a UI pass in Chrome as admin and agent1. No application code under `src/` was changed.

## Verdict: BLOCK (cheap fixes; re-test after)

Most of the core works: auth, RBAC isolation on records, dedupe under concurrency, bulk, imports, exports, MCP, HMAC webhooks with retries, and the UI flows all pass. The build is still blocked, for two reasons:

- **Partial-update bug.** Zod v4 `.partial()` still applies `.default()` values, so every PATCH silently resets fields the caller did not send. Through the API, renaming `lead.email` turns dedupe off and renaming `stage` erases its options. In the UI, the enable/disable toggle on a webhook erases the inbound mapping and makes an outbound subscription fire on every event. This is silent data loss, and it is reachable from the UI.
- **Idempotency cache is not scoped per user.** It is keyed only by workspace. Another user who sends the same key and body gets the first user's cached response, which bypasses RBAC.

Each fix is a few lines. Fix the Critical and High items below, re-run `tests/e2e`, and the build is shippable.

## Baseline

| Check | Result |
|---|---|
| `pnpm db:seed` | OK: 5 users, 2,000 leads |
| `pnpm typecheck` | pass |
| `pnpm lint` | pass (0 problems) |
| `pnpm test` | 70/70 pass (9 files) |
| `pnpm build` | pass |
| E2E (Codex, `pnpm exec vitest run -c tests/e2e/vitest.config.ts`) | 54 tests: 39 pass, 15 fail. Every failure is a confirmed app bug. |

## Bugs (severity-ranked)

Confirmed-by: **Codex** = found by Codex and re-run by Claude · **Claude** = found by Claude's review or UI pass · **both** = found independently by both.

| # | Sev | Bug | Location | Repro | Confirmed |
|---|---|---|---|---|---|
| 1 | **Critical** | PATCH resets omitted props to schema defaults. Field: `config`, `required` and `isUnique` reset, so renaming `lead.email` **disables email dedupe** and renaming `stage` **wipes all stage options**. Inbound hook: `mapping`, `defaults` and `enabled` reset. Outbound: `events`, `objectKeys` and `enabled` reset (**subscribes to every event**). View: becomes `shared:true` with filters cleared. | `metadata/service.ts:196,203`; `webhooks/inbound.ts:65`; `webhooks/outbound.ts:56`; `app/api/v1/views/[id]/route.ts:5` + `views/service.ts:84`. Root cause: zod v4 `.partial()` keeps defaults. | `PATCH /api/v1/objects/lead/fields/email {"label":"E-mail"}` → `isUnique:false, config:{}`. `PATCH /webhooks/inbound/:id {"name":"x"}` → `mapping:{}, defaults:{}, enabled:true` | both |
| 2 | **Critical** | The same bug is reachable from the UI. The Settings → Webhooks enable/disable toggle sends only `{enabled}`, so toggling erases an inbound hook's mapping and defaults, and widens an outbound subscription to all events and objects. (The field-edit dialog sends every property, so it is safe.) | `components/crm/settings/webhooks-settings.tsx:57,256` + #1 | Toggle any hook in Settings, then GET it | Claude |
| 3 | **High** | Idempotency-Key is scoped per workspace, not per actor. agent2 PATCHing agent1's lead with the same key and body gets a 200 replay of agent1's full record, although agent2's direct GET is 404 (RBAC bypass). Two users who reuse a key on POST: the second user's create never happens and they receive the first user's record. | `http/idempotency.ts:20-21` (fingerprint and lookup omit user/apiKey) | `scripts/qa/claude-repros.ts` C5/C5b | Claude |
| 4 | **High** | The lead's `source` data field ("Lead Source") is shadowed by the system column `r.source`. Filtering or sorting by Lead Source silently uses the import/API source. In the UI, filtering "Lead Source is any of Website" returns **0 results**, and the sort is unordered. | `records/filters.ts:20,130,151` | `filters=[{"field":"source","op":"eq","value":"website"}]` → total 0, while 24 of 200 sampled leads have `data.source=website` | Claude (UI + API) |
| 5 | **High** | Non-numeric input is stored as `0` in number and currency fields: `"abc"`, `"N/A"` and `"invalid"` all become `0`. This silently corrupts `deal_value` on imports. | `records/values.ts:36` (`Number("")===0`) | `POST lead {"deal_value":"abc"}` → 201, `deal_value:0` | both |
| 6 | **High** | Export does not stream with backpressure. The ReadableStream `start()` drains the whole DB cursor no matter how fast the client reads. With 8 paused clients on a 100k-row (13 MB) export, server RSS rose by about 200 MB and every DB query had finished while the clients were still paused. At 1M rows a few slow clients can OOM the server. | `exports/service.ts:42-50` (should use `pull()`) | scratch test: 8 paused `GET …/export` clients | Claude |
| 7 | **High** | Task PATCH does not check access to `recordId`. An agent can attach their task to any record id, and `GET /tasks` then shows that record's name. The join does not check workspace either, so in a multi-tenant setup this would leak across tenants. | `tasks/service.ts:91-95` (no `assertRecordVisible`), `:50` | agent1 PATCHes a task with agent2's lead id → `record.title` shows the hidden lead name | Claude |
| 8 | Medium | The login rate limit is keyed on the client-supplied `X-Forwarded-For`, so brute force is unlimited by rotating that header. | `app/api/auth/login/route.ts:13` | 15 wrong passwords with rotating XFF → all 401, no 429 | Claude |
| 9 | Medium | Invalid filter values return 500: a non-uuid `ownerId`, a non-date `createdAt`/`updatedAt`, or `in`/`nin` with `[]`. | `records/filters.ts:41,48,106` | `filters=[{"field":"ownerId","op":"eq","value":"abc"}]` → 500 | both |
| 10 | Medium | Phone formats `091-XXXXXXXXXX` (rejected with 422) and `+91 (0) XXXXXXXXXX` (normalised to a different number, `+910…`) do not dedupe. ARCH-REVIEW H4 lists `091-` as a format that must collapse. | `lib/phone.ts:31,35` | PUT upsert with `091-9466493659` → 422 | both |
| 11 | Medium | A malformed CSV (unterminated quote) silently swallows the rest of the file into one cell. The job reports success with no row errors, so rows are lost. | `imports/service.ts:104-107` (Papa errors ignored) | `name,email\nok1,..\n"broken,..\nok2,..` → total 2, failed 0 | both |
| 12 | Medium | CSV formula injection: exported cells beginning with `= + - @` are not neutralised. | `exports/service.ts:44,49` (no `escapeFormulae`) | name `=HYPERLINK(...)` → exported as is | Claude |
| 13 | Medium | Adding a `required` field to an object that already has records makes every existing record un-editable: any PATCH returns 422 "x is required". The UI's Add-field dialog offers "Required". | `records/service.ts:185`, `metadata/service.ts:175` | add a required field, then PATCH an old record's name → 422 | Claude |
| 14 | Medium | Outbound `record.created`/`record.updated` payload shapes differ between single and bulk/import/webhook writes. For example, bulk omits `owner`, and bulk updates omit `ownerId`, `createdAt` and `source`. | `records/bulk.ts:188,247` vs `records/service.ts:165,217` | C13 | Claude |
| 15 | Medium | OpenAPI omits 30 v1 operations (objects, fields, keys, hooks, imports, tasks, views, users, me). | `http/openapi.ts:133` | `docs/qa/openapi-coverage.json` | Codex |
| 16 | Medium | 2-character search scans the whole table: `q=an` runs at p50 1.2 s and 36 req/s, against p50 26 ms and 1.8k req/s for `q=sharma` on 334k records (ARCH-REVIEW H6). | `search/service.ts:14`, `records/filters.ts:142` | load test | both (Codex measured, Claude attributed) |
| 17 | Low | Searching a phone the way agents type it (`94825 07714`, `+91 94825…`, `0948…`) finds nothing; only the bare digits match. | `search/service.ts:13` | C9 | Claude |
| 18 | Low | Timestamp filters compare µs-precision DB values with the ms-precision values the API returns, so `createdAt eq <returned value>` excludes the record itself. | `records/service.ts:37`, `filters.ts:41` | Codex #8 | Codex |
| 19 | Low | 405 responses and unknown `/api/v1/*` paths return an empty body or Next's HTML 404 instead of the JSON error envelope. | framework default | `PUT /api/v1/search` → 405 empty | both |
| 20 | Low | An agent PATCH that includes its own unchanged `ownerId` returns 403. An agent upsert that matches another agent's lead returns 404, and bulk says "belongs to another owner" (existence leak, ARCH-REVIEW L4). | `records/service.ts:177`, `bulk.ts:216` | C11/C12 | Claude |
| 21 | Low (UX) | An agent can open `/imports` directly and gets the full upload UI, even though the API will 403. Rows in the list are `<tr onClick>` rather than links, so there is no open-in-new-tab or keyboard navigation. The sidebar lists every same-named object ("QA objects" ×15) with no way to tell them apart. | `app/(app)/imports`, record table | UI pass | Claude |

Refuted or not-a-bug: none of Codex's 11 bugs was a false positive; all reproduced. A failed delivery to a loopback URL would only be expected if the worker ran without `CRM_ALLOW_PRIVATE_WEBHOOKS=1`; Codex set it correctly. Logout leaves the JWT valid for replay; that is known (ARCH-REVIEW L3) and not counted here.

## Performance

| Metric | Result |
|---|---|
| CSV import, 100k rows, raw `text/csv`, upsert into a new object | 30.9 s → **3,237 rows/s** (an earlier run: 21.9 s, 4,571 rows/s). Below the ~30k rows/s design target. |
| Streaming export, 100k rows (13 MB) | TTFB **5–6 ms**, full body **0.70–0.74 s**; 100,000 rows; comma, quote and newline round-trip exact |
| Load: list leads (50 conns, 20 s, session) | 349 req/s · p50 135 ms · p95 212 ms · p99 274 ms · 0 errors |
| Load: search `q=an` | 36 req/s · p50 1,228 ms · p95 1,851 ms · p99 1,937 ms · 0 errors |
| Load: create record | 704 req/s · p50 63 ms · p95 100 ms · p99 177 ms · 0 errors |
| Claude extra: search `q=sharma` (10 s, 334k records) | 1,807 req/s · p50 26 ms · p99 52 ms |
| Claude extra: list `?q=sharma` | 1,082 req/s · p50 44 ms · p99 73 ms |
| Concurrency dedupe: 20 parallel PUTs, 10 bulk calls and 10 webhook posts on one phone in 4 formats | exactly **1** record ✔ |
| Rate limit: API key | 429 + `Retry-After` after the 600 burst ✔ |

## Coverage summary

- **Codex e2e (54 tests, 5 files):**
  - sessions and bad logins
  - RBAC for four roles, two agents, and agent/marketing API keys
  - objects and fields
  - every field type's validation
  - record CRUD, merge and clear, plus the audit trail
  - phone/email dedupe and split identity
  - bulk at 1000 and 1001
  - Idempotency-Key replay and conflict for POST, PUT and PATCH
  - every filter op across types, plus injection-style keys
  - search, sort and pagination edges
  - 100k import and export with escaping
  - multipart import with bad rows and owner mapping
  - inbound webhooks (object, array, form, mapping, defaults, disabled, bad token, events)
  - outbound HMAC plus worker retries (500, 500, 200 under the same delivery id)
  - API-key and inbound 429s
  - MCP: initialize, tools/list, all 14 tools, error path and 401
  - OpenAPI structure, `$ref`s and coverage
  - inert-markup XSS round-trips
  - tasks, views and users
- **Claude repros:** 15 additional probes (see the script), plus concurrency dedupe and export backpressure.
- **UI pass (Chrome):**
  - Admin, all working: login; search, filter, sort and paginate the lead list; create lead (a `<b>` payload rendered escaped); stage change; owner change; inline edit; note; small CSV import with a row error and owner mapping; add field; create API key; create inbound webhook; Developer page; logout.
  - agent1: sees only 502 own leads; Import/Export are hidden; owner chip is read-only; stage change works.
  - No application console errors (the only errors came from a password-manager extension).
- **Not covered:** Google Sheets import from a real public sheet; executable XSS in the browser (Codex only used inert markup; React escaping was verified with `<b>`); multi-instance behaviour; 1M-row runs.

## Codex test quality review

- **Real assertions, not vacuous.** Codex's helper `json()` asserts the status, the content type and, on errors, the error envelope. Tests compare full objects (`toEqual(r)`), check result membership for every filter op, verify HMAC with `node:crypto` against the raw body, and count retry copies per delivery id. There are no `expect(true)` calls. Tests that document bugs fail, as instructed; `expect.soft` appears once.
- **Good judgement:**
  - set `CRM_ALLOW_PRIVATE_WEBHOOKS=1` for the worker
  - logged in each role once (respecting the login limiter)
  - used fresh API keys for the 429 test
  - created its own object for the 100k run
  - found the partial-PATCH class of bug, the most important finding of the pass
- **Gaps Claude found:**
  - The Lead Source shadowing: Codex tested filters on custom objects, and never on the seeded `lead` fields where the clash lives.
  - Cross-user Idempotency-Key replay.
  - Task `recordId` leak.
  - Login limiter bypass via XFF.
  - Export backpressure: Codex measured a fast client only.
  - CSV formula injection.
  - Required-field lock-out.
  - Webhook payload shape drift.
  - The UI-reachable path to bug #1.
  - Codex treated 2-character search latency as a number, not a bug.
- **Scope reductions:** Codex deliberately skipped executable XSS payloads and destructive SQL strings ("inert markup"), which is weaker than the prompt asked. It also left about 115k QA rows in the dev DB; cleanup re-seeded it.
- **Minor:** the load test's create scenario adds 14k leads to the shared `lead` object; the vitest config prints a native-loader warning (cosmetic).

## Files

- `tests/e2e/*.e2e.ts`, `tests/e2e/vitest.config.ts`: the Codex suite. Named `*.e2e.ts` so the root `pnpm test` still runs only the 70 unit tests.
- `scripts/qa/load.ts`: autocannon load test (Codex).
- `scripts/qa/claude-repros.ts`: Claude's repros.
- `docs/qa/CODEX-REPORT.md`, `e2e-output.txt`, `load-results.json`, `csv-results.json`, `openapi-coverage.json`.
