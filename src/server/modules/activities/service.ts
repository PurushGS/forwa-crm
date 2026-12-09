import { desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { Actor } from "../../auth/actor";
import { assertCan } from "../../auth/policy";
import { db } from "../../db/client";
import { activities } from "../../db/schema";
import { enqueueEvents } from "../events/outbox";
import { getObject } from "../metadata/service";
import { getRecord } from "../records/service";
import { applySystemPatch } from "../records/system-patch";
import { planActivity } from "../sales/activities";
import { logActivities } from "./log";

export const MANUAL_ACTIVITY_TYPES = ["note", "call", "email", "whatsapp", "meeting"] as const;

export const activityInputSchema = z.object({
  type: z.enum(MANUAL_ACTIVITY_TYPES),
  body: z.string().max(20_000).default(""),
  /**
   * `call` payload: { disposition, subDisposition?, durationSec?, notes?, nextFollowUpAt? } (see sales/activities.ts).
   * `override: true` lets a manager+ log a WhatsApp on a DND lead.
   */
  payload: z.record(z.string(), z.unknown()).default({}),
  override: z.boolean().optional(),
});
export type ActivityInput = z.input<typeof activityInputSchema>;

const serialize = (a: typeof activities.$inferSelect) => ({
  id: a.id,
  recordId: a.recordId,
  type: a.type,
  actorId: a.actorId,
  actorLabel: a.actorLabel,
  body: a.body,
  payload: a.payload,
  createdAt: a.createdAt.toISOString(),
});
export type Activity = ReturnType<typeof serialize>;

export async function listActivities(actor: Actor, objectKey: string, recordId: string, limit = 200): Promise<Activity[]> {
  await getRecord(actor, objectKey, recordId); // enforces tenant + ownership scope
  const rows = await db.select().from(activities).where(eq(activities.recordId, recordId)).orderBy(desc(activities.createdAt)).limit(Math.min(limit, 500));
  return rows.map(serialize);
}

export async function addActivity(actor: Actor, objectKey: string, recordId: string, input: ActivityInput): Promise<Activity> {
  assertCan(actor, "records.write");
  const record = await getRecord(actor, objectKey, recordId);
  const parsed = activityInputSchema.parse(input);
  const obj = await getObject(actor.workspaceId, objectKey);
  const plan = planActivity(actor, obj, record, parsed);
  const row = await db.transaction(async (tx) => {
    const [created] = await logActivities(tx, actor, [{ recordId, type: parsed.type, body: plan.body, payload: plan.payload }]);
    // The call activity is the audit for these record fields, so the patch logs no "updated" entry.
    if (plan.recordPatch) await applySystemPatch(tx, actor, obj, recordId, plan.recordPatch, { source: actor.via });
    // Touch the record so "recently updated" sorting and sync consumers see the interaction.
    await tx.execute(sql`update records set updated_at = now() where id = ${recordId}`);
    await enqueueEvents(tx, actor.workspaceId, [{ type: "activity.created", objectKey, data: { activity: serialize(created), recordId } }]);
    return created;
  });
  return serialize(row);
}
