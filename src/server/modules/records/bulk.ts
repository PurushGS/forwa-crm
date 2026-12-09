import { and, inArray, sql } from "drizzle-orm";
import type { Actor } from "../../auth/actor";
import { assertCan, can } from "../../auth/policy";
import { db } from "../../db/client";
import { records, type ActivityType } from "../../db/schema";
import { AppError } from "../../lib/errors";
import { uuidv7 } from "../../lib/ids";
import { recordAccess } from "../access/service";
import { logActivities, type NewActivity } from "../activities/log";
import { enqueueEvents, type DomainEvent } from "../events/outbox";
import { getObject } from "../metadata/service";
import { buildWhere } from "./filters";
import { runAfterWrite, runBeforeCreate, runBeforeUpdate, type CreateRow, type HookScope, type UpdateRow, type WrittenRecord } from "./hooks";
import "./hooks.registry";
import { extractKeys, findByKeys, keyId } from "./keys";
import { assignableOwners } from "./service";
import { buildSearchText, diffData, mergeData, normalizeData, stageField, type RecordData } from "./values";

export const BULK_MAX = 1000;

export type BulkItem = { data: RecordData; ownerId?: string | null };
export type BulkError = { index: number; error: string };
export type BulkResult = { created: number; updated: number; failed: number; errors: BulkError[] };
export type BulkOptions = {
  mode: "upsert" | "create";
  source: string;
  unknown?: "reject" | "strip";
  createdActivity?: ActivityType;
};

type Prepared = { index: number; data: RecordData; ownerId: string | null | undefined; keys: ReturnType<typeof extractKeys> };

const message = (e: unknown) => (e instanceof AppError ? e.message : e instanceof Error ? e.message : String(e));

/** Owner ids in the batch that exist (keys) and that the actor's scope may assign to (values). */
const validOwnerIds = (actor: Actor, items: BulkItem[]) => assignableOwners(actor, [...new Set(items.map((i) => i.ownerId).filter((o): o is string => !!o))]);

/**
 * Write up to BULK_MAX records in one transaction: one key lookup, one multi-row insert, one
 * set-based update. Shared by the bulk API, CSV/Sheets imports and array webhook payloads.
 */
export async function bulkWrite(actor: Actor, objectKey: string, items: BulkItem[], opts: BulkOptions): Promise<BulkResult> {
  assertCan(actor, "records.write");
  if (items.length > BULK_MAX) throw new AppError("bad_request", `At most ${BULK_MAX} records per batch`);
  const obj = await getObject(actor.workspaceId, objectKey);
  const errors: BulkError[] = [];
  const fail = (index: number, error: string) => errors.push({ index, error });
  const reassign = can(actor, "records.reassign");
  const owners = await validOwnerIds(actor, items);

  // 1. Normalize + collapse duplicates inside the batch (later rows merge into the first).
  const prepared: Prepared[] = [];
  const byKey = new Map<string, Prepared>();
  items.forEach((item, index) => {
    try {
      const data = normalizeData(obj, item.data ?? {}, { unknown: opts.unknown ?? "strip", requireAll: false });
      if (item.ownerId && !owners.has(item.ownerId)) throw new AppError("validation_failed", "ownerId does not match a user");
      if (item.ownerId !== undefined && !reassign && item.ownerId !== actor.userId) throw new AppError("forbidden", "You can only assign records to yourself");
      if (item.ownerId && reassign && !owners.get(item.ownerId)) throw new AppError("forbidden", "You can only assign records within your team");
      const keys = extractKeys(obj, data);
      const dup = opts.mode === "upsert" ? keys.map((k) => byKey.get(keyId(k))).find(Boolean) : undefined;
      if (dup) {
        dup.data = { ...dup.data, ...data };
        if (item.ownerId !== undefined) dup.ownerId = item.ownerId;
        for (const k of extractKeys(obj, dup.data)) if (!byKey.has(keyId(k))) byKey.set(keyId(k), dup);
        dup.keys = extractKeys(obj, dup.data);
        return;
      }
      const p: Prepared = { index, data, ownerId: item.ownerId, keys };
      if (opts.mode === "create" && keys.some((k) => byKey.has(keyId(k)))) throw new AppError("conflict", "Duplicate of an earlier row in this batch");
      keys.forEach((k) => byKey.set(keyId(k), p));
      prepared.push(p);
    } catch (e) {
      fail(index, message(e));
    }
  });

  const result: BulkResult = { created: 0, updated: 0, failed: 0, errors };
  if (!prepared.length) return { ...result, failed: errors.length };

  const events: DomainEvent[] = [];
  await db.transaction(async (tx) => {
    // 2. One lookup for every unique key in the batch.
    const existing = await findByKeys(tx, obj.id, prepared.flatMap((p) => p.keys));
    const creates: Prepared[] = [];
    const updates = new Map<string, Prepared>();
    const routeToUpdate = (p: Prepared, matchId: string) => {
      if (opts.mode === "create") fail(p.index, "A record with the same unique value already exists");
      else if (updates.has(matchId)) updates.get(matchId)!.data = { ...updates.get(matchId)!.data, ...p.data };
      else updates.set(matchId, p);
    };
    for (const p of prepared) {
      const matchId = p.keys.map((k) => existing.get(keyId(k))).find(Boolean);
      if (matchId) routeToUpdate(p, matchId);
      else creates.push(p);
    }

    const scope: HookScope = { actor, obj, tx, source: opts.source, upsert: opts.mode === "upsert", onReject: (i, e) => fail(i, e.message) };
    const { inserted, lost, written: created } = await insertMany(tx, scope, creates, opts, events, fail);
    // Rows whose keys were claimed by a concurrent writer after our lookup become updates of the winner.
    if (lost.length) {
      const winners = await findByKeys(tx, obj.id, lost.flatMap((p) => p.keys));
      for (const p of lost) {
        const matchId = p.keys.map((k) => winners.get(keyId(k))).find(Boolean);
        if (matchId) routeToUpdate(p, matchId);
        else fail(p.index, "Unique value conflict, please retry");
      }
    }
    result.created = inserted;
    const { matched, written: updated } = await updateMany(tx, scope, updates, events, fail, reassign);
    result.updated = matched;
    const extra = await runAfterWrite(scope, { created, updated });
    await logActivities(tx, actor, extra.activities);
    await enqueueEvents(tx, actor.workspaceId, [...events, ...extra.events]);
  });

  return { ...result, failed: errors.length, errors: errors.sort((a, b) => a.index - b.index) };
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Insert keys in a stable order so concurrent batches lock them consistently (no deadlocks). */
const sortKeys = <T extends { f: string; v: string }>(rows: T[]) => rows.sort((a, b) => (a.f === b.f ? (a.v < b.v ? -1 : a.v > b.v ? 1 : 0) : a.f < b.f ? -1 : 1));

async function insertKeys(tx: Tx, objectId: string, rows: { f: string; v: string; r: string }[]): Promise<Set<string>> {
  if (!rows.length) return new Set();
  const claimed = await tx.execute<{ record_id: string; field_key: string; value: string }>(sql`
    insert into record_keys (object_id, field_key, value, record_id)
    select ${objectId}::uuid, k.f, k.v, k.r from jsonb_to_recordset(${JSON.stringify(sortKeys(rows))}::jsonb) as k(f text, v text, r uuid)
    on conflict do nothing
    returning record_id, field_key, value`);
  return new Set([...claimed].map((c) => `${c.record_id}\u0000${c.field_key}\u0000${c.value}`));
}

/**
 * Insert new records, then claim their unique keys. A key lost to a concurrent writer (ON CONFLICT
 * waits for the other transaction, then skips) means that row must not exist as a duplicate: it is
 * deleted again and handed back as `lost` so the caller can update the winner instead.
 */
async function insertMany(
  tx: Tx,
  scope: HookScope,
  creates: Prepared[],
  opts: BulkOptions,
  events: DomainEvent[],
  fail: (i: number, e: string) => void,
): Promise<{ inserted: number; lost: Prepared[]; written: WrittenRecord[] }> {
  const { actor, obj } = scope;
  const required = obj.fields.filter((f) => f.required);
  const valid = creates.filter((p) => {
    const missing = required.find((f) => p.data[f.key] == null);
    if (missing) fail(p.index, `${missing.key} is required`);
    return !missing;
  });
  if (!valid.length) return { inserted: 0, lost: [], written: [] };
  const reassign = can(actor, "records.reassign");
  // Hooks mutate copies: a row that later loses a key race is re-routed as an update of the original input.
  const drafts = await runBeforeCreate(
    scope,
    valid.map((p): CreateRow => ({ index: p.index, data: mergeData({}, p.data), ownerId: !reassign ? actor.userId : p.ownerId === undefined ? actor.userId : p.ownerId, requestedOwnerId: p.ownerId })),
  );
  const draftOf = new Map(drafts.map((d) => [d.index, d]));
  const rows = valid.filter((p) => draftOf.has(p.index));
  if (!rows.length) return { inserted: 0, lost: [], written: [] };
  const now = new Date();
  const values = rows.map((p) => {
    const draft = draftOf.get(p.index)!;
    const data = mergeData({}, draft.data);
    return {
      id: uuidv7(),
      workspaceId: actor.workspaceId,
      objectId: obj.id,
      data,
      ownerId: draft.ownerId,
      searchText: buildSearchText(obj, data),
      createdBy: actor.userId,
      source: opts.source,
      createdAt: now,
      updatedAt: now,
    };
  });
  await tx.insert(records).values(values);
  const keyRows = values.flatMap((v) => extractKeys(obj, v.data).map((k) => ({ f: k.fieldKey, v: k.value, r: v.id })));
  const claimed = await insertKeys(tx, obj.id, keyRows);
  const lostIds = new Set(keyRows.filter((k) => !claimed.has(`${k.r}\u0000${k.f}\u0000${k.v}`)).map((k) => k.r));
  if (lostIds.size) await tx.delete(records).where(inArray(records.id, [...lostIds])); // cascades its claimed keys
  const lost = rows.filter((_, i) => lostIds.has(values[i].id));
  values.splice(0, values.length, ...values.filter((v) => !lostIds.has(v.id)));
  if (!values.length) return { inserted: 0, lost, written: [] };

  await logActivities(
    tx,
    actor,
    values.map((v) => ({ recordId: v.id, type: opts.createdActivity ?? "created", payload: { source: opts.source } })),
  );
  for (const v of values) {
    events.push({
      type: "record.created",
      objectKey: obj.key,
      data: { record: { id: v.id, objectKey: obj.key, data: v.data, ownerId: v.ownerId, createdAt: now.toISOString(), updatedAt: now.toISOString(), source: v.source } },
    });
  }
  return { inserted: values.length, lost, written: values.map((v) => ({ id: v.id, data: v.data, ownerId: v.ownerId, before: null, changes: {} })) };
}

async function updateMany(
  tx: Tx,
  scope: HookScope,
  updates: Map<string, Prepared>,
  events: DomainEvent[],
  fail: (i: number, e: string) => void,
  reassign: boolean,
): Promise<{ matched: number; written: WrittenRecord[] }> {
  const { actor, obj } = scope;
  if (!updates.size) return { matched: 0, written: [] };
  const ids = [...updates.keys()];
  // Matches the actor can't see (scope, locked views) fail per row, exactly like a PATCH would.
  const visibleRows = await tx.execute<{ id: string }>(
    sql`select r.id from records r where ${buildWhere(actor, obj, {}, await recordAccess(actor, obj))} and r.id in (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})`,
  );
  const visible = new Set([...visibleRows].map((r) => r.id));
  const current = await tx
    .select({ id: records.id, data: records.data, ownerId: records.ownerId })
    .from(records)
    .where(and(inArray(records.id, ids), sql`deleted_at is null`))
    .for("update");

  type Row = (typeof current)[number];
  const drafts: UpdateRow[] = [];
  const rowOf = new Map<number, Row>();
  for (const row of current) {
    const p = updates.get(row.id)!;
    if (!visible.has(row.id)) {
      fail(p.index, "Matching record belongs to another owner");
      updates.delete(row.id);
      continue;
    }
    rowOf.set(p.index, row);
    drafts.push({
      index: p.index,
      id: row.id,
      current: { data: row.data, ownerId: row.ownerId },
      patch: p.data,
      data: mergeData(row.data, p.data),
      ownerId: reassign && p.ownerId !== undefined ? (p.ownerId ?? null) : row.ownerId,
      requestedOwnerId: p.ownerId,
    });
  }
  const live = new Set((await runBeforeUpdate(scope, drafts)).map((d) => d.index));
  for (const d of drafts) if (!live.has(d.index)) updates.delete(d.id);

  type Candidate = { row: Row; p: Prepared; next: RecordData; changes: ReturnType<typeof diffData>; ownerChanged: boolean; owner: string | null };
  const candidates: Candidate[] = [];
  const unchanged: WrittenRecord[] = [];
  for (const d of drafts.filter((x) => live.has(x.index))) {
    const row = rowOf.get(d.index)!;
    const next = mergeData({}, d.data);
    const changes = diffData(row.data, next);
    const ownerChanged = d.ownerId !== row.ownerId;
    if (Object.keys(changes).length || ownerChanged) candidates.push({ row, p: updates.get(row.id)!, next, changes, ownerChanged, owner: d.ownerId });
    else unchanged.push({ id: row.id, data: row.data, ownerId: row.ownerId, before: { data: row.data, ownerId: row.ownerId }, changes: {} });
  }

  // A key an update would add may already belong to another record: report per row, never steal it.
  const keyOwners = await findByKeys(tx, obj.id, candidates.flatMap((c) => extractKeys(obj, c.next)));
  const stageKey = stageField(obj)?.key;
  const changed: { id: string; data: RecordData; st: string; owner: string | null }[] = [];
  const written: WrittenRecord[] = [...unchanged];
  const activities: NewActivity[] = [];
  for (const { row, p, next, changes, ownerChanged, owner } of candidates) {
    const clash = extractKeys(obj, next).find((k) => (keyOwners.get(keyId(k)) ?? row.id) !== row.id);
    if (clash) {
      fail(p.index, `A record with ${clash.fieldKey} '${clash.value}' already exists`);
      updates.delete(row.id);
      continue;
    }
    changed.push({ id: row.id, data: next, st: buildSearchText(obj, next), owner });
    written.push({ id: row.id, data: next, ownerId: owner, before: { data: row.data, ownerId: row.ownerId }, changes });

    const { [stageKey ?? ""]: stageChange, ...fieldChanges } = changes;
    if (Object.keys(fieldChanges).length) activities.push({ recordId: row.id, type: "updated", payload: { changes: fieldChanges } });
    if (stageKey && stageChange) {
      activities.push({ recordId: row.id, type: "stage_changed", payload: { field: stageKey, ...stageChange } });
      events.push({ type: "record.stage_changed", objectKey: obj.key, data: { recordId: row.id, ...stageChange } });
    }
    if (ownerChanged) activities.push({ recordId: row.id, type: "owner_changed", payload: { from: row.ownerId, to: owner } });
    events.push({ type: "record.updated", objectKey: obj.key, data: { recordId: row.id, changes, record: { id: row.id, objectKey: obj.key, data: next } } });
  }

  // Matched rows count as updated even when nothing changed (idempotent re-imports).
  const matched = current.length - (ids.length - updates.size);
  if (!changed.length) return { matched, written };

  await tx.execute(sql`
    update records r set data = v.data, search_text = v.st, owner_id = v.owner, updated_at = now()
    from jsonb_to_recordset(${JSON.stringify(changed)}::jsonb) as v(id uuid, data jsonb, st text, owner uuid)
    where r.id = v.id`);

  // Re-derive unique keys for changed rows (e.g. a phone added via an email match).
  const uniqueKeys = obj.fields.filter((f) => f.isUnique).map((f) => f.key);
  if (uniqueKeys.length) {
    const changedIds = changed.map((c) => c.id);
    await tx.execute(sql`delete from record_keys where object_id = ${obj.id} and record_id in (${sql.join(changedIds.map((i) => sql`${i}::uuid`), sql`, `)})`);
    const keyRows = changed.flatMap((c) => extractKeys(obj, c.data).map((k) => ({ f: k.fieldKey, v: k.value, r: c.id })));
    const claimed = await insertKeys(tx, obj.id, keyRows);
    // Only a concurrent writer can take a key between the check above and here: abort rather than lose dedupe.
    if (claimed.size !== keyRows.length) throw new AppError("conflict", "A concurrent write claimed a unique value; retry the batch");
  }
  await logActivities(tx, actor, activities);
  return { matched, written };
}
