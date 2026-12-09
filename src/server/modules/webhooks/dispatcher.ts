import { eq, sql } from "drizzle-orm";
import { db } from "../../db/client";
import { webhookDeliveries } from "../../db/schema";
import { signPayload } from "../../lib/crypto";
import { assertPublicUrl } from "../../lib/net-guard";

export const MAX_ATTEMPTS = 8;
const TIMEOUT_MS = 10_000;

/** 10s, 20s, 40s ... capped at 1h. */
export const backoffSeconds = (attempts: number) => Math.min(3600, 10 * 2 ** Math.max(0, attempts - 1));

type DueDelivery = { id: string; event: string; payload: unknown; attempts: number; url: string; secret: string };

/**
 * Claim due deliveries with SKIP LOCKED and push them a lease into the future, so concurrent
 * workers (and the in-process flusher) never double-send.
 */
async function claimDue(limit: number): Promise<DueDelivery[]> {
  const rows = await db.execute<DueDelivery>(sql`
    with due as (
      select d.id from webhook_deliveries d
      where d.status = 'pending' and d.next_attempt_at <= now()
      order by d.next_attempt_at
      limit ${limit}
      for update skip locked
    )
    update webhook_deliveries d set next_attempt_at = now() + interval '2 minutes'
    from due, webhook_subscriptions s
    where d.id = due.id and s.id = d.subscription_id
    returning d.id, d.event, d.payload, d.attempts, s.url, s.secret`);
  return [...rows];
}

export async function deliver(d: DueDelivery): Promise<boolean> {
  const body = JSON.stringify(d.payload);
  const ts = Math.floor(Date.now() / 1000).toString();
  let status: number | null = null;
  let error: string | null = null;
  try {
    // Re-check at send time: DNS may have changed since the subscription was saved.
    await assertPublicUrl(d.url);
    const res = await fetch(d.url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "user-agent": "ForwaCRM-Webhooks/1.0",
        "x-crm-event": d.event,
        "x-crm-delivery": d.id,
        "x-crm-timestamp": ts,
        "x-crm-signature": signPayload(d.secret, ts, body),
      },
      body,
      redirect: "manual", // never follow redirects into internal networks
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    status = res.status;
    if (!res.ok) error = res.status >= 300 && res.status < 400 ? `HTTP ${res.status} (redirects are not followed)` : `HTTP ${res.status}`;
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }

  const attempts = d.attempts + 1;
  if (!error) {
    await db
      .update(webhookDeliveries)
      .set({ status: "delivered", attempts, responseStatus: status, deliveredAt: new Date(), lastError: null })
      .where(eq(webhookDeliveries.id, d.id));
    return true;
  }
  const exhausted = attempts >= MAX_ATTEMPTS;
  await db
    .update(webhookDeliveries)
    .set({
      status: exhausted ? "failed" : "pending",
      attempts,
      responseStatus: status,
      lastError: error.slice(0, 500),
      nextAttemptAt: new Date(Date.now() + backoffSeconds(attempts) * 1000),
    })
    .where(eq(webhookDeliveries.id, d.id));
  return false;
}

export async function processDueDeliveries(limit = 50, concurrency = 10): Promise<number> {
  const due = await claimDue(limit);
  for (let i = 0; i < due.length; i += concurrency) await Promise.all(due.slice(i, i + concurrency).map(deliver));
  return due.length;
}

let flushTimer: ReturnType<typeof setTimeout> | null = null;

/** Opportunistic, non-blocking delivery right after a commit; the worker is the durable backstop. */
export function scheduleFlush() {
  if (process.env.CRM_DISABLE_INLINE_DELIVERY === "1" || flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    processDueDeliveries().catch((e) => console.error("[webhooks] inline flush failed", e));
  }, 250);
  flushTimer.unref?.();
}
