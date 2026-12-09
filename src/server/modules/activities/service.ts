import { desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { Actor } from "../../auth/actor";
import { assertCan } from "../../auth/policy";
import { db } from "../../db/client";
import { activities, apiKeys, type ApiKeyKind } from "../../db/schema";
import { consumeWriteBudget } from "../apikeys/budget";
import { enqueueEvents } from "../events/outbox";
import { getRecord } from "../records/service";
import { logActivities } from "./log";

export const MANUAL_ACTIVITY_TYPES = ["note", "call", "email", "whatsapp", "meeting"] as const;

export const activityInputSchema = z.object({
  type: z.enum(MANUAL_ACTIVITY_TYPES),
  body: z.string().max(20_000).default(""),
  payload: z.record(z.string(), z.unknown()).default({}),
});
export type ActivityInput = z.input<typeof activityInputSchema>;

/** `actorKind` is the API key's kind when the activity came through a key ("ai_agent" shows as AI in the timeline). */
const serialize = (a: typeof activities.$inferSelect, actorKind: ApiKeyKind | null) => ({
  id: a.id,
  recordId: a.recordId,
  type: a.type,
  actorId: a.actorId,
  actorLabel: a.actorLabel,
  apiKeyId: a.apiKeyId,
  actorKind,
  body: a.body,
  payload: a.payload,
  createdAt: a.createdAt.toISOString(),
});
export type Activity = ReturnType<typeof serialize>;

export async function listActivities(actor: Actor, objectKey: string, recordId: string, limit = 200): Promise<Activity[]> {
  await getRecord(actor, objectKey, recordId); // enforces tenant + ownership scope
  const rows = await db
    .select({ a: activities, kind: apiKeys.kind })
    .from(activities)
    .leftJoin(apiKeys, eq(apiKeys.id, activities.apiKeyId))
    .where(eq(activities.recordId, recordId))
    .orderBy(desc(activities.createdAt))
    .limit(Math.min(limit, 500));
  return rows.map((r) => serialize(r.a, r.kind));
}

export async function addActivity(actor: Actor, objectKey: string, recordId: string, input: ActivityInput): Promise<Activity> {
  assertCan(actor, "records.write");
  await getRecord(actor, objectKey, recordId);
  const parsed = activityInputSchema.parse(input);
  const row = await db.transaction(async (tx) => {
    await consumeWriteBudget(tx, actor, 1);
    const [created] = await logActivities(tx, actor, [{ recordId, type: parsed.type, body: parsed.body, payload: parsed.payload }]);
    // Touch the record so "recently updated" sorting and sync consumers see the interaction.
    await tx.execute(sql`update records set updated_at = now() where id = ${recordId}`);
    await enqueueEvents(tx, actor.workspaceId, [{ type: "activity.created", objectKey, data: { activity: serialize(created, actor.kind ?? null), recordId } }]);
    return created;
  });
  return serialize(row, actor.kind ?? null);
}
