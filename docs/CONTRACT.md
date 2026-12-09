# Forwa CRM — Build Contract (source of truth for all agents)

## ⚠️ v0.1 SCOPE (overrides the rest of this file where they conflict)

Goal: make v0.1 *exist* — small, working, shippable — on an architecture that is world-class and won't need rewriting to scale. Breadth comes later.

Architecture is NOT negotiable (keep it full quality): layering, metadata-driven objects/fields, record_keys dedupe, actor + RBAC on every service call, transactional outbox, single record service shared by REST/MCP/webhook/import, streaming import/export, API keys, error envelope, indexes, migrations, tests on the core.

v0.1 features IN: login/logout · objects & fields (API + minimal settings UI to add a field) · records list (search, simple filters, sort, pagination) · create/edit record · record page (details + activity timeline with notes & audit) · owner assignment · CSV import (upsert) + Google Sheet URL import · streaming CSV export · API keys · REST v1 + OpenAPI · inbound webhooks · outbound webhooks + worker · MCP server · seed data.

DEFERRED (do not build now; leave clean extension points): dashboard charts/`/api/v1/dashboard`, kanban board, saved-views UI (keep `views` table + minimal API only), tasks UI (keep tasks API minimal), command palette, bulk-action toolbar, users-management UI, inbound/outbound webhook delivery-log UIs (API is enough), dark mode polish, mobile layout polish.

UI direction: NOT a Superleap clone. Original, minimal, calm, fast — few screens done really well rather than many screens. Our own visual identity.

Stack: Next.js 16.5 App Router (`cacheComponents: true` — scaffold default, kept; dynamic data is read inside `<Suspense>`), React 19, TypeScript strict, Tailwind v4, Drizzle ORM + postgres.js (v3) on Postgres 14, zod v4, jose, papaparse, lucide-react, @modelcontextprotocol/sdk 1.32 (`WebStandardStreamableHTTPServerTransport`).
Next 16 notes: `middleware.ts` is now `proxy.ts` (export `proxy`). Route `params` / `searchParams` are Promises. `cookies()`/`headers()` are async. Read `node_modules/next/dist/docs/` when unsure.

DB: `postgres://localhost:5432/forwa_crm` (dev), `forwa_crm_test` (tests). Migrations: edit `src/server/db/schema.ts` → `npx drizzle-kit generate` → `npx tsx scripts/migrate.ts`.

## v0.1 changes (QA fix pass, Dec 2026)

Backwards-compatible changes to the public API made after the v0.1 QA review:

- **Filter/sort keys: data fields win over system columns.** A `field` that names a data field always means that field (the lead's `source` select is "Lead Source"). System columns can always be addressed with a `$` prefix: `$ownerId`, `$createdAt`, `$updatedAt`, `$source` (import/API origin). Unprefixed `ownerId|createdAt|updatedAt` keep working because field keys are lowercase snake_case and can't collide with them; only `source` changed meaning, and it was never documented as a system key.
- **Timestamp filters match the whole millisecond**, so `createdAt eq <value returned by the API>` finds that record (the DB stores microseconds).
- **Invalid filter values are 422 `validation_failed`** (non-uuid `ownerId`, unparseable dates, `in`/`nin` with an empty list, non-numeric values on number fields) instead of 500.
- **List `meta.total` is exact up to 10,000.** Above that the server stops counting and returns the planner's estimate with `meta.totalIsEstimate: true` (the UI shows "10,000+" or "~3.0M"). Export streams every row regardless.
- **`q` with 1–2 characters is a prefix match** on the record's search text (index-backed); 3+ characters remain a substring match. `/search` still ignores 1-character terms.
- **PATCH only changes the properties you send** (fields, views, tasks, inbound/outbound webhooks). Omitted properties are never reset to their create-time defaults.
- **Idempotency-Key is scoped per actor and route**: (workspace, user or API key, method, path, key). The same key from another user or on another path is a new request.
- **Number/currency values that aren't numbers are 422 field errors** (`"N/A"` used to be stored as `0`).
- **Unknown `/api/v1` paths return 404 and unsupported methods 405**, both in the JSON error envelope (405 includes `Allow`).
- **CSV export prefixes `'`** to text cells starting with `= + - @`, tab or CR (spreadsheet formula injection); plain numbers such as `+919876543210` are left as is.
- **CSV import reports malformed rows** (an unterminated quote fails that row with a "Malformed CSV" error instead of silently swallowing the rest of the file).
- **Login rate limit** is keyed on email + the client IP from the platform header (`x-vercel-forwarded-for` / `x-real-ip`), never `X-Forwarded-For`. Deployments must sit behind a proxy that sets those headers.

## v0.1.1 additions (wave 0 foundation)

Additive only:
- `GET /api/v1/teams` (any user) → `{data: Team[]}`, where `Team = {id, name, leadUserId, memberIds, createdAt}`. `POST` (admin) `{name, leadUserId?, memberIds?}` → 201. `GET|PATCH|DELETE /api/v1/teams/:id`; PATCH `memberIds` replaces the membership, and a user is in at most one team.
- `GET /api/v1/notifications?unread=1&limit=30` → `{data: Notification[], meta: {unread}}`, where `Notification = {id, type, title, body, recordId, objectKey, readAt, createdAt}`. Returns the acting user's own notifications; API keys get an empty list. `POST /api/v1/notifications/read` `{ids: uuid[]}` or `{all: true}` → `{data: {updated}}`.
- `User` gains `teamId` and `available`. API keys gain `kind` (`user` by default; semantics are owned by F5).

## v0.1.1 additions (access: F1 team scope, F2 roles, F3 locked views)

- **Roles are data.** `RoleDef = {key, name, permissions: Permission[], recordScope: "own"|"team"|"all", isSystem}`. Built-ins: `admin` (everything, all; immutable), `manager` (all), `agent` (own), `marketing` (all; no export by default), `team_lead` (team; write + reassign), `ops` / `finance` / `leadership` (all; read-only). Export is granted to admin and manager only by default. Permissions: `records.write records.delete records.import records.export records.reassign schema.manage users.manage integrations.manage views.manage_shared audit.read`. `records.read_all` is gone: visibility is the role's `recordScope`.
- `GET /api/v1/roles` (any user) → `{data: RoleDef[]}`. `POST` (users.manage) `{key, name, permissions?, recordScope?}` → 201 (409 duplicate key). `GET|PATCH|DELETE /api/v1/roles/:key`; PATCH `{name?, permissions?, recordScope?}` takes effect on the next request; the admin role's permissions and scope can't change (422); built-in roles can't be deleted (422); a role used by a user or live API key can't be deleted (409).
- `User.role` and `ApiKey.role` are any role key of the workspace (unknown key → 422). `POST /api/v1/users` accepts `teamId?`. New `PATCH /api/v1/users/:id` (users.manage) `{name?, role?, teamId?, active?}`; you can't change your own role or deactivate yourself (422).
- `GET /api/v1/me` adds `user.teamId` and `scope`; `permissions` comes from the workspace's role row.
- **Record visibility** (every path: list, get, update, delete, bulk, search, export, activities, tasks, MCP): `own` = owner is me; `team` = owner is me or a member of my team or of a team I lead (API key actors with a team: that team's members); `all` = everything. Out-of-scope records are 404. Holders of `records.reassign` with a non-`all` scope can only assign owners inside their scope (403 otherwise). Tasks follow the same scope on their assignee.
- **Views** gain `assignedRoleKeys: string[]`, `assignedTeamIds: uuid[]`, `locked: boolean` (setting any needs `views.manage_shared`, else 403; a locked view must be assigned to at least one role or team, 422). A view is visible if shared, mine, or assigned to my role or team. `GET /api/v1/views` lists views assigned to the caller across objects.
- **Locked views** assigned to the caller's role or team are mandatory filters on every read path for that object, counts included. Several locked views: a record matching ANY of them is visible (OR between views), always AND-ed with the scope. Caller filters and `viewId` can only narrow further. List responses carry `meta.locked: [{id, name}]` when locked views apply. Only `views.manage_shared` holders can edit or delete an assigned/locked view.

## Layering (strict)

```
src/server/db/        schema + client               (exists)
src/server/lib/       errors, crypto                (exists)
src/server/auth/      actor, policy (RBAC), session (exists)
src/server/modules/<domain>/   pure business logic. Every public fn takes `actor: Actor` first. No Next.js imports.
src/server/http/      route helpers: resolve actor (session cookie OR `Authorization: Bearer crm_...` API key), zod parse, AppError → JSON
src/server/mcp/       MCP server; tools call the same module services
src/app/api/**        thin route handlers only (parse → service → respond)
src/app/(app)/**      UI (design agent). Talks to backend ONLY via `src/lib/api-client.ts` → /api/v1 (dogfoods the public API)
src/components/**     reusable UI primitives (design agent)
```

Ownership: **backend agent** → `src/server/**`, `src/app/api/**`, `src/proxy.ts`, `scripts/**`, `tests/**`, `drizzle/**`.
**design agent** → `src/app/(app)/**`, `src/app/login/**`, `src/app/layout.tsx`, `src/app/page.tsx`, `src/app/globals.css`, `src/components/**`, `src/lib/**`.
**architecture agent** → `docs/**` only (except this file).

## Domain model (see schema.ts)
workspaces · users(role: admin|manager|agent|marketing) · objects (record types, runtime-creatable) · fields (typed; `stage` type has options with category open|won|lost; `isUnique` = dedupe key) · records (`data` jsonb keyed by field key; `ownerId` column) · record_keys (dedupe index) · activities (timeline + audit) · tasks · views (smartboards) · api_keys · inbound_webhooks/inbound_events · webhook_subscriptions/webhook_deliveries (outbox) · import_jobs.

RBAC: `src/server/auth/policy.ts`. Agents only see/edit records where `ownerId = self`.

## HTTP API (all JSON, base `/api/v1`, auth = session cookie or Bearer API key)

Envelope: success → `{ "data": ..., "meta"?: {...} }`. Error → `{ "error": { "code": string, "message": string, "details"?: any } }` with matching HTTP status.

Auth (not under v1):
- `POST /api/auth/login` `{email,password}` → sets `crm_session` cookie, `{data:{user}}`
- `POST /api/auth/logout`

Core:
- `GET  /api/v1/me` → `{data:{user:{id,name,email,role}, workspace:{id,name}, permissions:string[]}}`
- `GET  /api/v1/users` → `{data: User[]}`; `POST /api/v1/users` (admin) `{name,email,role,password}`
- `GET  /api/v1/objects` → `{data: ObjectDef[]}` where `ObjectDef = {id,key,label,pluralLabel,icon,color,primaryField,isSystem,fields: FieldDef[]}`, `FieldDef = {id,key,label,type,config:{options?,targetObject?,currency?},required,isUnique,isSystem,showInTable,position}`
- `POST /api/v1/objects` (admin) · `POST /api/v1/objects/:object/fields` (admin) · `PATCH|DELETE /api/v1/objects/:object/fields/:fieldKey`

Records (`:object` = object key, e.g. `lead`):
- `GET /api/v1/objects/:object/records?q=&filters=<json ViewFilter[]>&sort=<field>:<asc|desc>&page=1&pageSize=50&viewId=` → `{data: Record[], meta:{page,pageSize,total}}`
  `Record = {id, objectKey, data:{...}, ownerId, owner:{id,name}|null, createdAt, updatedAt, source}`
  `ViewFilter = {field, op, value}`; ops: `eq neq contains not_contains in nin gt gte lt lte is_empty not_empty`. `field` may be a data field key or system `ownerId|createdAt|updatedAt` (data fields win on a name clash; `$ownerId|$createdAt|$updatedAt|$source` always mean the system column, see v0.1 changes).
- `POST /api/v1/objects/:object/records` `{data, ownerId?}` → 201 `{data: Record}`
- `PUT  /api/v1/objects/:object/records` (upsert by unique fields) `{data, ownerId?}` → `{data: Record, meta:{created:boolean}}`
- `POST /api/v1/objects/:object/records/bulk` `{records:[{data,ownerId?}], mode:"upsert"|"create"}` (≤1000) → `{data:{created,updated,failed,errors:[{index,error}]}}`
- `GET|PATCH|DELETE /api/v1/objects/:object/records/:id` (PATCH merges `data`; may set `ownerId`)
- `GET  /api/v1/objects/:object/records/:id/activities` → `{data: Activity[]}` `Activity={id,type,actorLabel,body,payload,createdAt}`
- `POST /api/v1/objects/:object/records/:id/activities` `{type:"note"|"call"|"email"|"whatsapp"|"meeting", body, payload?}`
- `GET  /api/v1/objects/:object/stats?groupBy=<fieldKey>` → `{data:[{value,count}]}` (for board columns & dashboards)
- `GET  /api/v1/objects/:object/export?format=csv&filters=&q=&viewId=` → streamed CSV (handles millions of rows via DB cursor)
- `POST /api/v1/objects/:object/import` multipart (`file`, `mode`, `mapping` JSON {csvHeader: fieldKey}) OR JSON `{sheetUrl, mode, mapping}` (Google Sheets) → `{data: ImportJob}`; streamed + batched, upsert on unique fields
- `GET  /api/v1/imports` · `GET /api/v1/imports/:id`

Views: `GET /api/v1/objects/:object/views` · `POST` `{name,layout,filters,sort,columns}` · `PATCH|DELETE /api/v1/views/:id`
Tasks: `GET /api/v1/tasks?assignee=me&status=open&recordId=` · `POST /api/v1/tasks` `{title,dueAt?,assigneeId?,recordId?,notes?}` · `PATCH /api/v1/tasks/:id`
Search: `GET /api/v1/search?q=` → `{data:[{id, objectKey, objectLabel, title, subtitle}]}` (cross-object, trigram)
Dashboard: `GET /api/v1/dashboard` → `{data:{totals:[{objectKey,label,count}], byStage:[{value,label,count}], recent:[Record], myOpenTasks:number, createdLast7d:[{day,count}]}}`

Integrations (admin):
- API keys: `GET|POST /api/v1/api-keys` (POST returns plaintext key once: `crm_<prefix>_<secret>`), `DELETE /api/v1/api-keys/:id`
- Inbound webhooks: `GET|POST /api/v1/webhooks/inbound` `{name, objectKey, mapping, defaults}` → includes `url` = `${APP_URL}/api/hooks/<token>`; `GET /api/v1/webhooks/inbound/:id/events`; `PATCH|DELETE`
- Public receiver: `POST /api/hooks/:token` (no auth besides token) — JSON object or array of objects → upserts records; logs inbound_events.
- Outbound: `GET|POST /api/v1/webhooks/outbound` `{name,url,events[],objectKeys[]}` (returns secret), `GET /api/v1/webhooks/outbound/:id/deliveries`, `PATCH|DELETE`. Headers: `X-CRM-Event`, `X-CRM-Timestamp`, `X-CRM-Signature` = hex HMAC-SHA256(secret, `${ts}.${body}`). Retries w/ exponential backoff (worker: `pnpm worker`, plus opportunistic in-process flush).
- OpenAPI: `GET /api/v1/openapi.json` (generated from live object metadata)
- MCP: `POST|GET|DELETE /api/mcp` (Streamable HTTP, stateless, Bearer API key). Tools: `list_objects, describe_object, search_records, list_records, get_record, create_record, update_record, upsert_record, delete_record, add_note, list_activities, create_task, list_tasks, bulk_upsert, pipeline_stats`.

## Seed (backend agent, `pnpm db:seed`)
Workspace "Forwa". Users (password `password123` for all — dev only): admin@forwa.dev (admin), manager@forwa.dev, agent1@forwa.dev, agent2@forwa.dev, marketing@forwa.dev.
Objects: `lead` (name, email*unique, phone*unique, stage[New, Contacted, Qualified, Follow-up, Call back, Non contact, Won(won), Lost(lost)], source select, program select, city, country, utm_source, utm_campaign, priority select, follow_up_date date, notes textarea, deal_value currency), `opportunity`, `payment`, `cohort`. ~2,000 realistic fake leads spread across owners/stages.
