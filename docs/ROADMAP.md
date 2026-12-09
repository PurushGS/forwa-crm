# Forwa CRM — Roadmap to a one-stop B2C revenue platform

**Context.** GrowthSchool, a B2C edtech, runs sales and marketing on Google Sheets plus Superleap. The goal is to own the stack: first replace Sheets as the system of record, then absorb the telephony, WhatsApp, workflow, marketing and payment surfaces, so that one platform covers the funnel from ad click to enrolled learner to referral.

Effort estimates assume 2–3 strong engineers working with AI coding agents.

---

## Phase 1 = v0.1: Lean, shippable core on full-quality foundations *(building now, about 1 week)*

**Goal:** make v0.1 exist on an architecture that never needs a rewrite. Only a few screens, each done well. Everything is programmable from day 1.

**Foundations (non-negotiable, full quality):**
- Strict layering, with one record service shared by REST, MCP, webhooks and import.
- A metadata-driven object and field model.
- `record_keys` dedupe at the database level.
- An actor plus RBAC check on every service call.
- A transactional outbox.
- Streaming import and export.
- API keys and the error envelope.
- Indexes and versioned migrations.
- Tests on the core.

**Features IN:**
- Login and logout.
- Objects and fields: API, plus a minimal settings UI to add a field.
- Records list: search, simple filters, sort and pagination.
- Create and edit records.
- Record page: details, plus an activity timeline with notes and the audit trail.
- Owner assignment.
- CSV import (upsert) and Google Sheet URL import.
- Streaming CSV export.
- API keys.
- REST v1 and OpenAPI.
- Inbound webhooks.
- Outbound webhooks with the worker.
- MCP server.
- Seed data.

**Exit criteria:**
- The active pipeline is migrated from Sheets via import and the live-sync webhook.
- Agents work leads in the CRM.
- p95 list load is under 400ms at 1M leads.
- A 100k-row import finishes in under 60 seconds.

## Phase 1.5 = v0.2: Deferred from v0.1 *(about 1–2 weeks; extension points already exist)*
- Dashboard charts and `/api/v1/dashboard` (needs a read replica later; see ARCHITECTURE §6).
- Kanban board by stage (`stats?groupBy=` plus a PATCH on the stage field).
- Saved-views UI. The `views` table and minimal API already exist.
- Tasks UI and My Tasks. The tasks API already exists.
- Cmd-K command palette over `/api/v1/search`.
- Bulk-action toolbar for reassigning, changing stage or deleting the selection; needs a `bulk_update` service op.
- Users management UI.
- Delivery-log and event-log UIs for inbound and outbound webhooks, with replay.
- An `audit_log` for admin actions (key created, role changed, export run).
- SSO (Google Workspace OIDC).
- Dark mode and mobile layout polish.

### Google Sheets migration runbook

1. **Inventory (day 1).** List every sheet and tab, its owner, column meanings and update cadence. Mark which ones are sources of truth and which are derived (pivot or report tabs do not get migrated).
2. **Field mapping (day 1–2).** For each source column, decide one of four treatments:
   - map it to an existing field;
   - create a new field (choose the type; a select needs its option list derived with `SELECT DISTINCT`);
   - fold it into notes;
   - drop it.

   Normalise stages to the canonical list (New, Contacted, Qualified, Follow-up, Call back, Non contact, Won, Lost) using a value map, for example "CB" or "callback" → `Call back`. Map owners by agent email.
3. **Dedupe strategy.**
   - Primary key: email (lower-cased, trimmed).
   - Secondary key: phone normalised to E.164 (strip spaces and dashes, default country code +91, strip a leading 0).
   - Where an email and a phone match different existing records, flag the row for manual merge. Never auto-merge.
   - Within a single sheet, the last-updated row wins and earlier ones go into the activity history as `imported` notes.
   - Across sheets, process them in order of trust: master sheet first, then team sheets.
4. **Dry run (day 2–3).** Import into a **staging workspace**, or a Neon branch, with `mode=upsert`. Review the import job's error report. Spot-check 50 random records per owner with each agent, and compare counts per stage and owner against the sheet pivots, allowing ±0.5%.
5. **Parallel run (1 week).**
   - Production import goes live. Sheets become **read-only for new leads**: ads, forms and landing pages post to CRM inbound webhooks.
   - Teams that still edit Sheets get a Google **Apps Script** `onEdit`/time-driven trigger that POSTs changed rows as JSON to `/api/hooks/<token>`. The upsert by email or phone keeps the CRM in sync live.
   - Run a nightly reconciliation script that diffs sheet counts against CRM counts and posts to Slack.
6. **Cutover (one evening).**
   - Freeze the Sheets (protect ranges, change sharing to view-only) and run a final delta import.
   - Switch the Superleap/Sheets webhooks over to CRM inbound URLs.
   - Announce the change and keep the Sheets archived for 90 days.
7. **Rollback:** outbound webhooks can mirror records back to a Sheet (via Apps Script `doPost`) during the first two weeks if a team must fall back.

```js
// Apps Script: live sync during the transition (Extensions → Apps Script)
function syncRow(e) {
  const sh = e.range.getSheet(), row = e.range.getRow();
  if (row === 1) return;
  const headers = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
  const values = sh.getRange(row, 1, 1, sh.getLastColumn()).getValues()[0];
  const payload = Object.fromEntries(headers.map((h, i) => [h, values[i]]));
  UrlFetchApp.fetch(PropertiesService.getScriptProperties().getProperty('CRM_HOOK_URL'), {
    method: 'post', contentType: 'application/json', payload: JSON.stringify(payload), muteHttpExceptions: true,
  });
}
```

---

## Phase 2: Engagement and automation *(about 5–6 weeks)*

**Goal:** agents never leave the CRM to call, WhatsApp or email, and no manual lead routing remains.

**Features**
- **Telephony and dialer** with Exotel, Knowlarity or Ozonetel through a provider adapter interface:
  - click-to-call with number masking;
  - progressive and predictive dialer queues built from a view;
  - call logs auto-attached to the timeline with the recording URL;
  - disposition and sub-disposition form after each call (Superleap's "Fill Disposition").
- **WhatsApp Business API** via Meta Cloud API directly, or a BSP such as Gupshup or Interakt:
  - a shared team inbox per record;
  - template messages with variables;
  - 24h session window tracking;
  - inbound messages create or attach to leads.
- **Email** through Gmail/Google Workspace OAuth sync for 1:1 email, plus a transactional sender (SES or Resend) for templates.
- **Visual workflow automation:**
  - Triggers: record created, record updated (field-change conditions), inbound webhook, schedule (cron), and stage entered or exited.
  - Actions: assign (round-robin, weighted, by rule), update field, send WhatsApp template, send email, create task, call an outbound webhook, wait/delay, and if/else branch.
  - Versioned and published; every run is logged per record (Superleap's "Automation Runs" tab).
- **Assignment rules:** round-robin per team, weighted by capacity, skipping agents who are absent or checked out, with re-enquiry routing back to the original owner.
- **SLA timers:** for example, "first call within 5 minutes of lead created". Breaches escalate to the manager and show as red badges on the list.
- **Forms and landing-page capture:** a hosted form builder, an embeddable JS snippet, UTM and click-ID auto-capture, and spam protection (Turnstile).
- **Reports builder:** group-by, count/sum, funnel by stage, agent leaderboard, connect-rate, time-to-first-call; scheduled email reports.

**Data-model additions:** `calls` (provider ids, duration, recording, disposition), `messages` (channel, direction, template, status), `conversations`, `workflows` / `workflow_versions` / `workflow_runs` / `workflow_steps`, `assignment_rules`, `teams` / `team_members`, `sla_policies` / `sla_timers`, `forms` / `form_submissions`, `reports`, `user_presence` (check-in/check-out).

**Integration points:** telephony provider webhooks into `/api/hooks/telephony/:provider`, WhatsApp webhooks, Gmail push, and the workflow engine running on durable workflows (Vercel Workflow, or a Temporal-style engine on AWS).

**Exit criteria:** Superleap is decommissioned. At least 95% of calls are logged automatically. Median time-to-first-contact is under 5 minutes. Zero leads are assigned manually.

---

## Phase 3: Marketing, revenue and learner lifecycle *(about 6–8 weeks)*

**Goal:** marketing runs campaigns from the CRM, revenue is tracked end to end, and closing a sale flows straight into learner onboarding.

**Features**
- **Segments and cohorts:** dynamic segments from view filters plus behavioural events, with static cohort snapshots (batch or cohort objects linking learners).
- **Campaigns and journeys:**
  - multi-step WhatsApp, email and SMS journeys with waits, branches, A/B splits and goals (conversion stops the journey);
  - frequency caps;
  - DND/NCPR and consent checks.
- **Attribution:**
  - UTM and click-ID (gclid/fbclid) capture on every touch into a `touchpoints` table;
  - first-touch, last-touch and position-based multi-touch models;
  - spend import from Meta and Google Ads to get CAC and ROAS per campaign, creative and agent.
- **Payments:**
  - Razorpay or Cashfree payment links from the record page;
  - webhooks mark payments paid and move the stage to Won;
  - partial payments, installments, and EMI/loan partner flows (for example Propelld, ShopSe, Bajaj Finserv) with application status tracking;
  - refunds and GST invoices.
- **Student onboarding:** on payment, create a learner record, enrol in a cohort, send the welcome journey, and provision LMS access via webhook.
- **Referral engine:** referral codes per learner, attribution of referred leads, a rewards ledger and payouts.

**Data-model additions:** `events` (behavioural, partitioned), `touchpoints`, `segments`, `campaigns` / `journeys` / `journey_runs`, `consents`, `payments` (provider, status, installments), `loan_applications`, `learners` and `enrollments` (or system objects), `referrals` / `rewards_ledger`, `ad_spend`.

**Integration points:** Razorpay/Cashfree webhooks, Meta and Google Ads APIs (spend plus offline conversion upload, which closes the loop for ad optimisation), LMS webhooks, and a WhatsApp BSP for broadcast.

**Exit criteria:** marketing sends 100% of campaigns from the CRM. CAC and ROAS are visible per campaign weekly. More than 90% of payments reconcile automatically. Onboarding is fully automatic.

---

## Phase 4: AI-native CRM *(about 6 weeks, overlapping Phase 3)*

**Goal:** every agent hour goes to the highest-value conversation, and repetitive conversations are handled by AI.

**Features**
- **Lead scoring:** a gradient-boosted model, then an LLM-feature hybrid, trained on won/lost history (source, program, city, engagement, response latency). A score and a "why" are shown on the list and used for dialer priority.
- **Call transcription and summarisation:** recordings in Hindi, English and Hinglish → transcript → summary, objections, next steps, an auto-filled disposition and an extracted follow-up date → timeline. QA scorecards per call.
- **AI SDR on WhatsApp:** answers FAQs (fees, curriculum, schedule), qualifies, books a counselling slot and hands off to a human with context. It operates through the CRM's own **MCP server** with a scoped API key.
- **Next-best-action:** per lead, suggests "call now", "send fee breakdown template" or "offer EMI", ranked by uplift.
- **Copilot:** a natural-language query box ("leads from Pune who attended the webinar but didn't pay") that compiles to view filters.

**Data-model additions:** `lead_scores` (versioned), `transcripts`, `ai_runs` (prompt, model, cost, outcome), `embeddings` (pgvector), `guardrail_events`.

**Exit criteria:** conversion lift of at least 15% on AI-prioritised queues in an A/B test. At least 40% of WhatsApp enquiries are resolved or qualified without a human. Disposition accuracy is at least 90%.

---

## Cross-cutting (every phase)
SSO with Google Workspace; an audit log for admin actions; DPDP rights tooling (export and erase); per-tenant rate limits; backups with PITR; staging with seeded data; Playwright smoke tests in CI; a load-test gate (1M-row import, 1M-row export, 200 concurrent list users) before each release.
