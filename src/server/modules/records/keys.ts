import { sql } from "drizzle-orm";
import type { DbOrTx } from "../../db/client";
import { recordKeys } from "../../db/schema";
import { AppError } from "../../lib/errors";
import type { ObjectDef } from "../metadata/service";
import { uniqueFields, type RecordData } from "./values";

export type RecordKey = { fieldKey: string; value: string };

export const keyId = (k: RecordKey) => `${k.fieldKey}\u0000${k.value}`;

export function extractKeys(obj: ObjectDef, data: RecordData): RecordKey[] {
  return uniqueFields(obj)
    .filter((f) => data[f.key] != null && data[f.key] !== "")
    .map((f) => ({ fieldKey: f.key, value: String(data[f.key]) }));
}

/** One query resolving any number of unique keys to the record that owns them. */
export async function findByKeys(tx: DbOrTx, objectId: string, keys: RecordKey[]): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  if (!keys.length) return found;
  const payload = JSON.stringify(keys.map((k) => ({ f: k.fieldKey, v: k.value })));
  const rows = await tx.execute<{ field_key: string; value: string; record_id: string }>(sql`
    select rk.field_key, rk.value, rk.record_id
    from record_keys rk
    join jsonb_to_recordset(${payload}::jsonb) as k(f text, v text) on rk.field_key = k.f and rk.value = k.v
    where rk.object_id = ${objectId}`);
  for (const r of rows) found.set(keyId({ fieldKey: r.field_key, value: r.value }), r.record_id);
  return found;
}

/** Claim keys for a record; throws 409 naming the record that already holds a key. */
export async function claimKeys(tx: DbOrTx, objectId: string, recordId: string, keys: RecordKey[]) {
  if (!keys.length) return;
  const inserted = await tx
    .insert(recordKeys)
    .values(keys.map((k) => ({ objectId, recordId, fieldKey: k.fieldKey, value: k.value })))
    .onConflictDoNothing()
    .returning({ fieldKey: recordKeys.fieldKey, value: recordKeys.value });
  if (inserted.length === keys.length) return;
  const got = new Set(inserted.map(keyId));
  const clash = keys.find((k) => !got.has(keyId(k)))!;
  const owners = await findByKeys(tx, objectId, [clash]);
  throw new AppError("conflict", `A record with ${clash.fieldKey} '${clash.value}' already exists`, {
    field: clash.fieldKey,
    existingRecordId: owners.get(keyId(clash)),
  });
}

export async function releaseKeys(tx: DbOrTx, objectId: string, recordId: string, keys?: RecordKey[]) {
  if (keys && !keys.length) return;
  if (!keys) {
    await tx.execute(sql`delete from record_keys where object_id = ${objectId} and record_id = ${recordId}`);
    return;
  }
  const payload = JSON.stringify(keys.map((k) => ({ f: k.fieldKey, v: k.value })));
  await tx.execute(sql`
    delete from record_keys rk using jsonb_to_recordset(${payload}::jsonb) as k(f text, v text)
    where rk.object_id = ${objectId} and rk.record_id = ${recordId} and rk.field_key = k.f and rk.value = k.v`);
}

/** Move a record's keys from `before` to `after` data. */
export async function syncKeys(tx: DbOrTx, obj: ObjectDef, recordId: string, before: RecordData, after: RecordData) {
  const oldKeys = extractKeys(obj, before);
  const newKeys = extractKeys(obj, after);
  const newIds = new Set(newKeys.map(keyId));
  const oldIds = new Set(oldKeys.map(keyId));
  await releaseKeys(tx, obj.id, recordId, oldKeys.filter((k) => !newIds.has(keyId(k))));
  await claimKeys(tx, obj.id, recordId, newKeys.filter((k) => !oldIds.has(keyId(k))));
}
