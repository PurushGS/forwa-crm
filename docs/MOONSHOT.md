# Moonshot: the Autonomous Revenue OS

> **Every lead gets a dedicated AI counsellor, every human becomes a supervisor, and the system optimises for learner lifetime value, not for closing the call.**

## The pitch

Today a B2C edtech funnel works like this: ads → form → a lead sits in a queue → an agent calls 1–3 times in office hours → most leads go cold. Contact rates sit around 30–40%. Speed-to-lead is measured in hours. The best counsellor's pitch lives in one person's head. Sales and learning are separate silos.

Flip it. The moment a lead exists, an **AI counsellor** owns it. The counsellor:

- **Converses 24×7** on WhatsApp and voice, in the lead's language (Hindi, Tamil, Telugu, Kannada, Marathi, Bengali, Hinglish), within seconds of the enquiry.
- **Qualifies** goals, background, budget and timeline, and **books** a counselling slot with a human, or keeps going if the lead is ready.
- **Negotiates within guardrails.** Scholarships, EMI plans and batch dates come from a policy table; it never invents an offer.
- **Collects payment** with a Razorpay link or an EMI application, then **onboards**: cohort enrolment, LMS access, a welcome call.
- **Escalates** to a human supervisor on low confidence, high deal value, distress or an explicit request, and hands over a full summary.

Humans move up the stack: supervisors watch dashboards of live AI conversations, take over hot ones, coach the system, and handle the 10–20% of conversations that need empathy or authority.

The system **learns from every outcome.** Each won or lost conversation is labelled, and an offline loop mines winning objection-handling and offer sequences. Those become proposed script and policy changes that are A/B tested automatically before they are promoted.

Finally, a **Learner Graph** connects marketing touchpoints → sales conversation → payment → course engagement → completion → job outcome → referrals and reviews. The optimisation target becomes **LTV**: completion, upsell and referrals. A lead who would buy but drop out in week 2 is a bad sale, and the counsellor learns to steer that person to the right program instead.

## Why now
- Frontier models now handle Indic and code-mixed conversation and tool use reliably. Speech-to-text and text-to-speech latency for Indian languages is under a second, which is enough for natural voice.
- **MCP gives the agent a safe, typed way to act on the CRM.** We already ship an MCP server, and every action goes through the same RBAC, validation and audit trail as a human.
- WhatsApp is the default channel in India, and the Business API with interactive flows and payments makes chat-to-checkout possible.
- Unit economics: an AI conversation costs ₹2–10, while a human counsellor-hour costs ₹300–600 and covers about 8–12 meaningful conversations.

## Architecture sketch

```mermaid
flowchart TB
  L[Lead created<br/>webhook / form / ad] --> ORCH[Counsellor Orchestrator<br/>durable workflow per lead]
  ORCH --> WA[WhatsApp channel]
  ORCH --> VO[Voice channel<br/>STT → LLM → TTS, barge-in]
  ORCH --> POL[Policy engine<br/>offers, discounts, eligibility, DND, quiet hours]
  ORCH --> MCP[CRM MCP server<br/>scoped key: read lead, add note,<br/>update stage, create task, payment link]
  ORCH --> KB[Knowledge base<br/>programs, fees, FAQs — RAG over approved docs only]
  ORCH -->|confidence < τ or trigger| HUM[Supervisor console<br/>live takeover, whisper, approve]
  MCP --> CRM[(CRM: records, activities, outbox)]
  CRM --> LG[(Learner Graph<br/>touch → convo → pay → learn → refer)]
  LG --> LEARN[Learning loop<br/>outcome labelling, script mining,<br/>bandit A/B on prompts & offers]
  LEARN --> POL
  LEARN --> ORCH
  CRM --> EVAL[Eval harness<br/>replay transcripts, red-team, regression gates]
```

Key design choices:
- **The AI holds no special privileges.** It acts only through MCP with a role-scoped API key. Every utterance and action becomes an activity on the record, so the audit trail is free.
- **Offers come from data, not from the model.** The LLM picks among policy-approved offers; it never makes up a price or a promise.
- **There is one durable workflow per lead,** which survives restarts and waits days for replies or scheduled follow-ups. It runs on Vercel Workflow or Temporal.
- **Evals gate every release.** We replay last week's 1,000 conversations against a new prompt or model and block the release on any regression in policy adherence, hallucination or conversion proxy.

## The two-week wedge
Do not boil the ocean on day 1. Pick the highest-leverage slice:

**"Speed-to-lead WhatsApp counsellor for after-hours leads."**
- Scope: leads arriving from 8pm to 9am (often 30–40% of ad leads), WhatsApp only, English and Hinglish, one flagship program.
- Behaviour: within 60 seconds, greet → answer the top 20 FAQs from an approved knowledge base → qualify on 4 questions → book a counselling slot for the morning shift. It never discusses discounts. It escalates on any question it cannot answer from the knowledge base.
- Build:
  1. A WhatsApp BSP webhook into the CRM.
  2. An orchestrator using an AI SDK agent with MCP tools (`get_record`, `add_note`, `update_record`, `create_task`).
  3. A Google Calendar slot tool.
  4. A supervisor view of conversations.
  5. Logging of every message as an activity.
- Experiment: a 50/50 holdout on after-hours leads, where control gets the current next-morning call.

## Metrics
- **North star:** enrolled learners × 90-day retention ÷ marketing spend (quality-adjusted CAC efficiency).
- **Funnel:** speed-to-first-touch (target under 60s), contact rate (target above 80% vs about 35%), qualified-to-booked rate, booked-to-paid rate, paid-to-week-4-active.
- **AI quality:** escalation rate, policy violations (target 0), hallucination rate on audited samples (target under 0.5%), CSAT after conversation, opt-out rate.
- **Economics:** cost per qualified lead, counsellor hours per enrolment.

## Risks and mitigations
| Risk | Mitigation |
|---|---|
| **TRAI / DND / UCC regulations**: unsolicited commercial communication rules, NCPR scrubbing, calling-hour limits | Respond only to inbound enquiries with recorded consent. Scrub against NCPR before outbound. Enforce quiet hours in the policy engine. Use registered headers and templates (DLT) for SMS. Use WhatsApp templates only outside the 24h session window. |
| **DPDP Act**: consent, purpose limitation, erasure | Consent captured per purpose at lead creation. An AI disclosure ("I'm an AI assistant") in the first message. Transcripts carry the same retention and erasure as records. Data stays in India. |
| **Hallucination** (wrong fee, fake promise, wrong job guarantee) | Retrieval only from approved documents. Offers come from the policy table. Output checks via regex and classifier for money, guarantees and placement claims. Low confidence leads to human handover. Weekly audits of sampled transcripts. |
| **Brand damage** (tone, pushiness, a viral screenshot) | A persona and style guide, red-team evals, a hard cap of 2 unanswered follow-ups, instant opt-out on "stop", and live supervisor takeover. |
| **Counsellor team resistance** | Position the AI as a lead warmer that books their calendar. Commission credit goes to the human on booked calls. Supervisors get a quota and a coaching role. |
| **Vendor lock-in and cost spikes** | Route model calls through a gateway with fallbacks. Cache knowledge-base answers. Track per-conversation cost and alert above the budget. |

## Kill criteria (at the 6-week review)
Stop or scale back to assistive-only if **any** of these hold:
- Booked-to-paid conversion for AI-booked leads is more than 10% worse than the human baseline, after controlling for lead mix.
- More than 1 confirmed policy violation (unauthorised offer, false claim) per 1,000 conversations after two prompt iterations.
- The opt-out or complaint rate is more than 2× the human baseline.
- There is no statistically significant lift in contact rate or speed-to-lead on the holdout.
- Fully loaded cost per enrolment is higher than the human-only path.

If the wedge wins, expand step by step: business-hours overflow → voice → payment collection → onboarding → the full Learner Graph and LTV optimisation.
