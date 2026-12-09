import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { systemActor, type Actor } from "../../auth/actor";
import { assertCan } from "../../auth/policy";
import { db } from "../../db/client";
import { inboundEvents, inboundWebhooks } from "../../db/schema";
import { env } from "../../env";
import { randomToken } from "../../lib/crypto";
import { AppError, notFound } from "../../lib/errors";
import { patchSchema } from "../../lib/zod";
import { logActivities } from "../activities/log";
import { getObject, getObjectById, type ObjectDef } from "../metadata/service";
import { BULK_MAX, bulkWrite, type BulkResult } from "../records/bulk";
import { extractKeys } from "../records/keys";
import { createRecord, upsertRecord } from "../records/service";
import { normalizeData, type RecordData } from "../records/values";

export const inboundInputSchema = z.object({
  name: z.string().min(1).max(80),
  objectKey: z.string().min(1),
  mapping: z.record(z.string(), z.string()).default({}),
  defaults: z.record(z.string(), z.unknown()).default({}),
  enabled: z.boolean().default(true),
});
export const inboundPatchSchema = patchSchema(inboundInputSchema);

type Row = typeof inboundWebhooks.$inferSelect;
const serialize = (w: Row, objectKey: string) => ({
  id: w.id,
  name: w.name,
  objectKey,
  url: `${env.APP_URL}/api/hooks/${w.token}`,
  mapping: w.mapping,
  defaults: w.defaults,
  enabled: w.enabled,
  createdAt: w.createdAt.toISOString(),
});
export type InboundWebhook = ReturnType<typeof serialize>;

async function load(actor: Actor, id: string) {
  const [row] = await db.select().from(inboundWebhooks).where(and(eq(inboundWebhooks.id, id), eq(inboundWebhooks.workspaceId, actor.workspaceId)));
  if (!row) throw notFound("Webhook");
  return row;
}

export async function listInbound(actor: Actor): Promise<InboundWebhook[]> {
  assertCan(actor, "integrations.manage");
  const rows = await db.select().from(inboundWebhooks).where(eq(inboundWebhooks.workspaceId, actor.workspaceId)).orderBy(desc(inboundWebhooks.createdAt));
  return Promise.all(rows.map(async (r) => serialize(r, (await getObjectById(actor.workspaceId, r.objectId)).key)));
}

export async function createInbound(actor: Actor, input: z.input<typeof inboundInputSchema>): Promise<InboundWebhook> {
  assertCan(actor, "integrations.manage");
  const parsed = inboundInputSchema.parse(input);
  const obj = await getObject(actor.workspaceId, parsed.objectKey);
  assertMapping(obj, parsed.mapping);
  const [row] = await db
    .insert(inboundWebhooks)
    .values({ workspaceId: actor.workspaceId, name: parsed.name, objectId: obj.id, mapping: parsed.mapping, defaults: parsed.defaults, enabled: parsed.enabled, token: `wh_${randomToken(24)}` })
    .returning();
  return serialize(row, obj.key);
}

export async function updateInbound(actor: Actor, id: string, input: z.input<typeof inboundPatchSchema>): Promise<InboundWebhook> {
  assertCan(actor, "integrations.manage");
  const current = await load(actor, id);
  const parsed = inboundPatchSchema.parse(input);
  const obj = parsed.objectKey ? await getObject(actor.workspaceId, parsed.objectKey) : await getObjectById(actor.workspaceId, current.objectId);
  if (parsed.mapping) assertMapping(obj, parsed.mapping);
  const [row] = await db
    .update(inboundWebhooks)
    .set({ name: parsed.name, mapping: parsed.mapping, defaults: parsed.defaults, enabled: parsed.enabled, objectId: obj.id }).where(eq(inboundWebhooks.id, id)).returning();
  return serialize(row, obj.key);
}

export async function deleteInbound(actor: Actor, id: string) {
  assertCan(actor, "integrations.manage");
  await load(actor, id);
  await db.delete(inboundWebhooks).where(eq(inboundWebhooks.id, id));
}

export async function listInboundEvents(actor: Actor, id: string, limit = 100) {
  assertCan(actor, "integrations.manage");
  await load(actor, id);
  const rows = await db.select().from(inboundEvents).where(eq(inboundEvents.webhookId, id)).orderBy(desc(inboundEvents.createdAt)).limit(limit);
  return rows.map((e) => ({ id: e.id, status: e.status, payload: e.payload, recordId: e.recordId, error: e.error, createdAt: e.createdAt.toISOString() }));
}

function assertMapping(obj: ObjectDef, mapping: Record<string, string>) {
  const bad = Object.keys(mapping).filter((k) => !obj.fields.some((f) => f.key === k));
  if (bad.length) throw new AppError("validation_failed", `Unknown fields in mapping: ${bad.join(", ")}`);
}

/** Read `a.b.0.c` from a nested payload. */
export function getPath(source: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((acc, part) => (acc != null && typeof acc === "object" ? (acc as Record<string, unknown>)[part] : undefined), source);
}

export function mapPayload(item: Record<string, unknown>, mapping: Record<string, string>, defaults: Record<string, unknown>): RecordData {
  const mapped = Object.keys(mapping).length ? Object.fromEntries(Object.entries(mapping).map(([field, path]) => [field, getPath(item, path)])) : item;
  const out: RecordData = { ...defaults };
  for (const [k, v] of Object.entries(mapped)) if (v !== undefined && v !== null && v !== "") out[k] = v;
  return out;
}

export type ReceiveResult = { recordId?: string; created?: boolean; bulk?: BulkResult };

/** Public receiver: token authenticates; payload is an object or an array of objects. */
export async function receiveWebhook(token: string, payload: unknown): Promise<ReceiveResult> {
  const [hook] = await db.select().from(inboundWebhooks).where(eq(inboundWebhooks.token, token));
  if (!hook || !hook.enabled) throw notFound("Webhook");
  const actor = { ...systemActor(hook.workspaceId, `Webhook: ${hook.name}`), via: "webhook" as const };
  const obj = await getObjectById(hook.workspaceId, hook.objectId);

  try {
    const items = Array.isArray(payload) ? payload : [payload];
    if (!items.every((i) => i && typeof i === "object" && !Array.isArray(i))) throw new AppError("bad_request", "Payload must be a JSON object or an array of objects");
    const data = (items as Record<string, unknown>[]).map((i) => mapPayload(i, hook.mapping, hook.defaults));

    let result: ReceiveResult;
    if (Array.isArray(payload)) {
      const total: BulkResult = { created: 0, updated: 0, failed: 0, errors: [] };
      for (let i = 0; i < data.length; i += BULK_MAX) {
        const r = await bulkWrite(actor, obj.key, data.slice(i, i + BULK_MAX).map((d) => ({ data: d })), { mode: "upsert", source: "webhook", unknown: "strip" });
        total.created += r.created;
        total.updated += r.updated;
        total.failed += r.failed;
        total.errors.push(...r.errors.map((e) => ({ ...e, index: e.index + i })));
      }
      result = { bulk: total };
    } else {
      const hasKey = extractKeys(obj, normalizeData(obj, data[0], { unknown: "strip", requireAll: false })).length > 0;
      const out = hasKey
        ? await upsertRecord(actor, obj.key, { data: data[0] }, { source: "webhook", unknown: "strip" })
        : { record: await createRecord(actor, obj.key, { data: data[0] }, { source: "webhook", unknown: "strip" }), created: true };
      // Repeat submissions (re-inquiries) stay visible on the timeline even when nothing changed.
      await logActivities(db, actor, [{ recordId: out.record.id, type: "webhook", body: hook.name, payload: { created: out.created, payload: items[0] as Record<string, unknown> } }]);
      result = { recordId: out.record.id, created: out.created };
    }
    await db.insert(inboundEvents).values({ webhookId: hook.id, status: "processed", payload: payload as object, recordId: result.recordId ?? null });
    return result;
  } catch (e) {
    await db.insert(inboundEvents).values({ webhookId: hook.id, status: "failed", payload: payload as object, error: e instanceof Error ? e.message : String(e) });
    throw e;
  }
}
