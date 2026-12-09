# CRM v0.1 QA report

December 9, 2026 · Existing production build at `http://localhost:3200` · `forwa_crm` dev database

**39 passed, 15 failed across 54 tests.** Eleven confirmed defects account for those failures. The highest-impact findings are partial updates that silently change webhook scope, field validation, and saved-view visibility.

| Test file | Area | Passed | Failed |
|---|---|---:|---:|
| core.e2e.ts | Sessions, four role profiles, two agent identities, restricted keys, schema, validation, records, audit, bulk, idempotency, tasks, views and users | 20 | 6 |
| query.e2e.ts | Filter operators and result membership, typed inputs, search, sorting and pagination | 9 | 5 |
| csv.e2e.ts | 100k import/export, job lookup, quoting, filtered export, multipart, bad rows, sheet URL validation and ownership | 3 | 1 |
| integrations.e2e.ts | Inbound formats, logs, outbound HMAC and retry, API-key and inbound rate limits, hook configuration | 4 | 2 |
| protocol.e2e.ts | MCP including all 14 tools, OpenAPI structure, route inventory and initial HTML | 3 | 1 |

All five files ran sequentially. The timestamp tests report multiple operator failures within one test per field. The TypeScript check passed. [Full run](e2e-output.txt) · [Additional regression](inbound-patch-output.txt)

## Performance

A raw CSV upsert into a new object created **100,000 records in 30.90 s (3,237 rows/s)**. The list total matched the job count. The export returned its first body bytes after **5.43 ms** and all **100,000 rows in 697.36 ms**. Timing ended at the last body chunk, before parsing. Papa Parse reported zero errors. Every exported name matched its source by unique key, including the comma, double quote and embedded newline fixture. [CSV measurements](csv-results.json)

Each scenario ran for 20 seconds with 50 connections and an admin session. Percentiles use individual completed HTTP responses. [Machine-readable results](load-results.json) · [Raw load output](load-output.txt)

| Scenario | Responses | Req/s | p50 ms | p95 ms | p99 ms | Max ms | Non-2xx | Errors | Timeouts |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| list | 6,975 | 348.8 | 135.0 | 212.2 | 274.2 | 432.5 | 0 | 0 | 0 |
| search | 728 | 36.4 | 1228.3 | 1850.8 | 1937.4 | 2112.2 | 0 | 0 | 0 |
| create | 14,088 | 704.4 | 63.1 | 99.9 | 177.2 | 836.9 | 0 | 0 | 0 |

## Confirmed bugs

Steps use an admin session and paths relative to `/api/v1`. A fresh custom object can be created with `POST /objects` and `{"key":"<unique_lowercase_key>","label":"QA","pluralLabel":"QA rows"}`.

1. **High — Renaming an outbound subscription re-enables it and clears both filters.** Create a disabled subscription with `events:["record.created"]` and `objectKeys:["lead"]`. Send only `{"name":"Renamed"}` to `PATCH /webhooks/outbound/{id}`. Expected both filters and the disabled state to survive. Actual response contained `enabled:true`, `events:[]` and `objectKeys:[]`. Empty arrays subscribe to all events and objects. Suspected sources are `src/server/modules/webhooks/outbound.ts:56` and `src/server/modules/events/outbox.ts:27`.
2. **High — Renaming an inbound webhook re-enables it and erases its mappings.** Create a disabled lead hook with `mapping:{"name":"title"}` and `defaults:{"city":"Pune"}`. Send only `{"name":"New name"}` to `PATCH /webhooks/inbound/{id}`. Expected only the name to change. Actual response contained `enabled:true`, `mapping:{}` and `defaults:{}`. Suspected source is `src/server/modules/webhooks/inbound.ts:65`.
3. **High — Renaming a field clears validation and deduplication settings.** Create a select field with one blue option, `required:true`, `isUnique:true` and `showInTable:false`. Send `{"label":"Colour"}` to `PATCH /objects/{object}/fields/{fieldKey}`. Expected the label alone to change. Actual response contained an empty config, both validation flags false and table visibility true. Suspected source is `src/server/modules/metadata/service.ts:196`.
4. **High — Renaming a private saved view makes it shared and clears its filter.** Create a lead view with `shared:false` and a name equality filter. Send `{"name":"Renamed view"}` to `PATCH /views/{id}`. Expected the original visibility and filter. Actual response contained `shared:true` and `filters:[]`. Suspected sources are `src/app/api/v1/views/[id]/route.ts:5` and `src/server/modules/views/service.ts:84`.
5. **High — Numeric validation accepts alphabetic input.** Add a number or currency field named `value`, then send `{"data":{"name":"QA","value":"invalid"}}` to `POST /objects/{object}/records`. Expected 422 with a field error. Both types returned 201. A read-only database check confirmed that both stored zero. The normalization code strips leading nonnumeric characters and converts an empty string to zero. Suspected source is `src/server/modules/records/values.ts:36`.
6. **Medium — CSV parser accepts an unterminated quote as a valid record.** Send a three-line body consisting of `name`, `good`, and `"unterminated` to `POST /objects/{object}/import` as `text/csv`. Expected one creation and a row 3 error. The job reported two creations, zero failures and no errors. Suspected source is `src/server/modules/imports/service.ts:104`.
7. **Medium — The requested 091 phone spelling fails upsert.** Upsert a fresh Indian mobile number starting with 9 using `PUT /objects/lead/records` and `{"data":{"name":"QA","phone":"<number>"}}`. Repeat using `091-<number>`. Expected 200 with the same ID and E.164 phone. Actual response was 422, “phone must be a valid phone number.” The four other requested spellings resolved to one ID, email case and whitespace matched, and split email/phone identity returned 409. Suspected source is `src/server/lib/phone.ts:35`.
8. **Medium — Filtering by a returned timestamp can exclude the record itself.** Create three records. Copy the middle record’s `createdAt` or `updatedAt` from JSON. GET `/objects/{object}/records` with the URL-encoded filter `[{"field":"createdAt","op":"eq","value":"<returned timestamp>"}]`, then repeat for `updatedAt`. Expected the middle ID. Both equality queries returned zero rows. Membership and boundary comparisons also disagreed with the returned values. The API serializes milliseconds while the query compares stored timestamps directly. A read-only database check found a fixture timestamp ending in .772813 seconds; its API value ends in .772Z. Suspected sources are `src/server/modules/records/service.ts:37` and `src/server/modules/records/filters.ts:41`.
9. **Medium — Invalid system filter values return HTTP 500.** GET the records list with `filters=[{"field":"ownerId","op":"eq","value":"unassigned"}]` URL-encoded. Repeat with `createdAt="yesterday-ish"` or `updatedAt="unknown"`. Each should produce a 4xx JSON validation error. All three returned 500. Suspected source is `src/server/modules/records/filters.ts:41`, which directly casts the input.
10. **Medium — OpenAPI omits 30 normalized v1 method/path combinations.** GET `/openapi.json`; compare its operations with the HTTP method exports under `src/app/api/v1/**/route.ts`, expanding each live object key. Expected every v1 route and method. Missing operations include object creation, fields, keys, hooks, imports history, tasks, views, users and session identity. No extra v1 operations were found. The documented public hook is outside v1. Local references resolved. Suspected source is `src/server/http/openapi.ts:133`. [Complete missing operation list](openapi-coverage.json)
11. **Low — Unsupported methods omit the JSON error envelope.** Send `PUT /objects` with `{}`. Expected 405 and `{"error":{"code":"…","message":"…"}}` with JSON content type. Actual response was 405 without a JSON content type. The framework handles this method outside the application error wrapper. Suspected route is `src/app/api/v1/objects/route.ts:4`.

## Observations and coverage limits

- The authenticated record page returned HTML containing the record ID and no literal fixture element. Record data loads client-side. The HTTP check covers the initial HTML only. JSON round trips preserved inert markup in a record, note, object label and field label. Executable XSS payloads, destructive SQL strings and prototype-key probes were excluded. Literal wildcard, quote, backslash, Unicode, long input, null, arrays and unknown fields were exercised.
- CSV coverage included raw and multipart requests, explicit owner-email mapping to `__owner`, valid and invalid rows, history and detail. Import from a public Google Sheet was unverified.
- The signed webhook receiver observed the create delivery three times under the same delivery ID, returning 500 twice and 200 on the third attempt. Update and delete each succeeded on the first attempt. The worker used the same private-loopback setting as the server.
- The run created persistent QA objects, users and records in the dev database, including benchmark data from the initial and final runs. The create-load scenario added leads under a unique per-run email prefix. Each temporary API key was revoked and each test webhook removed. Existing unit tests were outside this HTTP run.

## Reproduce

Run against the existing service on port 3200. Both commands create fresh QA data.

```sh
pnpm exec vitest run -c tests/e2e/vitest.config.ts
pnpm exec tsx scripts/qa/load.ts
```
