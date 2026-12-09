/**
 * F7 first touch / response TAT, maintained from the activities path in the same transaction.
 *
 * - first_touch_at + first_response_seconds: set once, by the first outbound activity (call,
 *   whatsapp, email, meeting) logged by the record's owner, or by anyone while it has no owner.
 *   Notes don't count: they are internal and never reach the customer.
 * - last_activity_at: every manual activity (notes included), by anyone.
 * Objects without these fields are left alone.
 */
import type { Actor } from "../../auth/actor";
import type { Tx } from "../../db/client";
import type { ObjectDef } from "../metadata/service";
import { applySystemPatch, lockForSystemUpdate } from "../records/system";
import type { RecordData } from "../records/values";

export const OUTBOUND_ACTIVITY_TYPES: readonly string[] = ["call", "whatsapp", "email", "meeting"];

export async function recordInteraction(tx: Tx, actor: Actor, obj: ObjectDef, recordId: string, type: string, at: Date) {
  const has = (key: string) => obj.fields.some((f) => f.key === key);
  if (!has("last_activity_at") && !has("first_touch_at")) return;
  const row = await lockForSystemUpdate(tx, actor.workspaceId, recordId);
  if (!row) return;
  const patch: RecordData = {};
  if (has("last_activity_at")) patch.last_activity_at = at.toISOString();
  const byOwner = row.ownerId === null || row.ownerId === actor.userId;
  if (has("first_touch_at") && row.data.first_touch_at == null && byOwner && OUTBOUND_ACTIVITY_TYPES.includes(type)) {
    patch.first_touch_at = at.toISOString();
    if (has("first_response_seconds")) patch.first_response_seconds = Math.max(0, Math.round((at.getTime() - row.createdAt.getTime()) / 1000));
  }
  await applySystemPatch(tx, recordId, patch);
}
