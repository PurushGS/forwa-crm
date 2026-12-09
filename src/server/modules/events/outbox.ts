import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import type { DbOrTx } from "../../db/client";
import { webhookDeliveries, webhookSubscriptions, type EventType } from "../../db/schema";
import { scheduleFlush } from "../webhooks/dispatcher";

export type DomainEvent = { type: EventType; objectKey?: string; data: unknown };

export type EventEnvelope = { id: string; type: EventType; workspaceId: string; occurredAt: string; data: unknown };

/**
 * Write outbound deliveries for every matching subscription. Call with the transaction that made
 * the change so events are never emitted for rolled-back writes (transactional outbox).
 */
export async function enqueueEvents(tx: DbOrTx, workspaceId: string, events: DomainEvent[]) {
  if (!events.length) return;
  const subs = await tx
    .select({ id: webhookSubscriptions.id, events: webhookSubscriptions.events, objectKeys: webhookSubscriptions.objectKeys })
    .from(webhookSubscriptions)
    .where(and(eq(webhookSubscriptions.workspaceId, workspaceId), eq(webhookSubscriptions.enabled, true)));
  if (!subs.length) return;

  const occurredAt = new Date().toISOString();
  const rows = events.flatMap((e) => {
    const envelope: EventEnvelope = { id: randomUUID(), type: e.type, workspaceId, occurredAt, data: e.data };
    return subs
      .filter((s) => (s.events.length === 0 || s.events.includes(e.type)) && (s.objectKeys.length === 0 || !e.objectKey || s.objectKeys.includes(e.objectKey)))
      .map((s) => ({ subscriptionId: s.id, event: e.type, payload: envelope }));
  });
  for (let i = 0; i < rows.length; i += 1000) await tx.insert(webhookDeliveries).values(rows.slice(i, i + 1000));
  if (rows.length) scheduleFlush();
}
