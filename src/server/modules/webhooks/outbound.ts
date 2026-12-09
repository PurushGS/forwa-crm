import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import type { Actor } from "../../auth/actor";
import { assertCan } from "../../auth/policy";
import { db } from "../../db/client";
import { EVENT_TYPES, webhookDeliveries, webhookSubscriptions } from "../../db/schema";
import { randomToken } from "../../lib/crypto";
import { assertPublicUrl } from "../../lib/net-guard";
import { notFound } from "../../lib/errors";
import { patchSchema } from "../../lib/zod";

export const outboundInputSchema = z.object({
  name: z.string().min(1).max(80),
  url: z.url().refine((u) => /^https?:\/\//.test(u), "must be http(s)"),
  events: z.array(z.enum(EVENT_TYPES)).default([]),
  objectKeys: z.array(z.string()).default([]),
  enabled: z.boolean().default(true),
});
export const outboundPatchSchema = patchSchema(outboundInputSchema);

type Row = typeof webhookSubscriptions.$inferSelect;
const serialize = (s: Row) => ({
  id: s.id,
  name: s.name,
  url: s.url,
  events: s.events,
  objectKeys: s.objectKeys,
  enabled: s.enabled,
  createdAt: s.createdAt.toISOString(),
});
export type OutboundWebhook = ReturnType<typeof serialize>;

async function load(actor: Actor, id: string) {
  const [row] = await db.select().from(webhookSubscriptions).where(and(eq(webhookSubscriptions.id, id), eq(webhookSubscriptions.workspaceId, actor.workspaceId)));
  if (!row) throw notFound("Webhook subscription");
  return row;
}

export async function listOutbound(actor: Actor): Promise<OutboundWebhook[]> {
  assertCan(actor, "integrations.manage");
  const rows = await db.select().from(webhookSubscriptions).where(eq(webhookSubscriptions.workspaceId, actor.workspaceId)).orderBy(desc(webhookSubscriptions.createdAt));
  return rows.map(serialize);
}

/** The signing secret is returned on creation only. */
export async function createOutbound(actor: Actor, input: z.input<typeof outboundInputSchema>): Promise<OutboundWebhook & { secret: string }> {
  assertCan(actor, "integrations.manage");
  const parsed = outboundInputSchema.parse(input);
  await assertPublicUrl(parsed.url);
  const secret = `whsec_${randomToken(24)}`;
  const [row] = await db.insert(webhookSubscriptions).values({ workspaceId: actor.workspaceId, secret, ...parsed }).returning();
  return { ...serialize(row), secret };
}

export async function updateOutbound(actor: Actor, id: string, input: z.input<typeof outboundPatchSchema>): Promise<OutboundWebhook> {
  assertCan(actor, "integrations.manage");
  const current = await load(actor, id);
  const parsed = outboundPatchSchema.parse(input);
  if (parsed.url) await assertPublicUrl(parsed.url);
  if (!Object.keys(parsed).length) return serialize(current);
  const [row] = await db.update(webhookSubscriptions).set(parsed).where(eq(webhookSubscriptions.id, id)).returning();
  return serialize(row);
}

export async function deleteOutbound(actor: Actor, id: string) {
  assertCan(actor, "integrations.manage");
  await load(actor, id);
  await db.delete(webhookSubscriptions).where(eq(webhookSubscriptions.id, id));
}

export async function listDeliveries(actor: Actor, id: string, limit = 100) {
  assertCan(actor, "integrations.manage");
  await load(actor, id);
  const rows = await db.select().from(webhookDeliveries).where(eq(webhookDeliveries.subscriptionId, id)).orderBy(desc(webhookDeliveries.createdAt)).limit(limit);
  return rows.map((d) => ({
    id: d.id,
    event: d.event,
    status: d.status,
    attempts: d.attempts,
    responseStatus: d.responseStatus,
    lastError: d.lastError,
    payload: d.payload,
    createdAt: d.createdAt.toISOString(),
    deliveredAt: d.deliveredAt?.toISOString() ?? null,
    nextAttemptAt: d.nextAttemptAt.toISOString(),
  }));
}
