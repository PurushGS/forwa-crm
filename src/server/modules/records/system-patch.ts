import { eq, sql } from "drizzle-orm";
import type { Actor } from "../../auth/actor";
import type { Tx } from "../../db/client";
import { records } from "../../db/schema";
import { AppError, notFound } from "../../lib/errors";
import { logActivities } from "../activities/log";
import { enqueueEvents } from "../events/outbox";
import type { ObjectDef } from "../metadata/service";
import { runAfterWrite, runBeforeUpdate, type HookScope, type UpdateRow } from "./hooks";
import "./hooks.registry";
import { buildSearchText, diffData, mergeData, normalizeData, stageField, type RecordData } from "./values";

/**
 * Apply a server-derived patch to one record inside the caller's transaction: the record side of
 * another write, e.g. a logged call updating `last_disposition`. Unlike updateRecord it joins the
 * caller's transaction and writes no "updated" audit entry, because the triggering activity is the
 * audit. Record hooks still run and `record.updated` is still emitted, so consumers stay in sync.
 *
 * The caller has already checked access to the record. Unique and stage fields are not accepted:
 * those need updateRecord's dedupe-key sync and stage audit.
 */
export async function applySystemPatch(tx: Tx, actor: Actor, obj: ObjectDef, id: string, patch: RecordData, opts: { source: string }) {
  const normalized = normalizeData(obj, patch, { unknown: "reject", requireAll: false });
  const stage = stageField(obj)?.key;
  const blocked = Object.keys(normalized).find((k) => k === stage || obj.fields.find((f) => f.key === k)?.isUnique);
  if (blocked) throw new AppError("bad_request", `applySystemPatch cannot change '${blocked}'`);

  const [current] = await tx.execute<{ data: RecordData; owner_id: string | null }>(
    sql`select data, owner_id from records where id = ${id} and workspace_id = ${actor.workspaceId} and deleted_at is null for update`,
  );
  if (!current) throw notFound("Record");
  const scope: HookScope = { actor, obj, tx, source: opts.source, upsert: false };
  const draft: UpdateRow = {
    index: 0,
    id,
    current: { data: current.data, ownerId: current.owner_id },
    patch: normalized,
    data: mergeData(current.data, normalized),
    ownerId: current.owner_id,
    requestedOwnerId: undefined,
  };
  await runBeforeUpdate(scope, [draft]);
  const next = mergeData({}, draft.data);
  const changes = diffData(current.data, next);
  if (!Object.keys(changes).length) return { changes };

  await tx.update(records).set({ data: next, searchText: buildSearchText(obj, next), updatedAt: new Date() }).where(eq(records.id, id));
  const extra = await runAfterWrite(scope, { created: [], updated: [{ id, data: next, ownerId: current.owner_id, before: { data: current.data, ownerId: current.owner_id }, changes }] });
  await logActivities(tx, actor, extra.activities);
  await enqueueEvents(tx, actor.workspaceId, [
    { type: "record.updated", objectKey: obj.key, data: { recordId: id, changes, record: { id, objectKey: obj.key, data: next, ownerId: current.owner_id } } },
    ...extra.events,
  ]);
  return { changes };
}
