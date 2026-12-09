import { and, eq, inArray, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import type { Actor } from "../../auth/actor";
import { assertCan, can } from "../../auth/policy";
import { db, type DbOrTx } from "../../db/client";
import { records, users, type ViewFilter, type ViewSort } from "../../db/schema";
import { AppError, forbidden, notFound } from "../../lib/errors";
import { logActivities, type NewActivity } from "../activities/log";
import { enqueueEvents, type DomainEvent } from "../events/outbox";
import { ownerScope, recordAccess, scopeOf } from "../access/service";
import { getObject, type ObjectDef } from "../metadata/service";
import { getView } from "../views/service";
import { buildOrder, buildWhere, type ListQuery } from "./filters";
import { runAfterWrite, runBeforeCreate, runBeforeUpdate, type CreateRow, type HookScope, type UpdateRow } from "./hooks";
import "./hooks.registry";
import { claimKeys, extractKeys, findByKeys, releaseKeys, syncKeys } from "./keys";
import { buildSearchText, diffData, mergeData, normalizeData, stageField, type NormalizeOptions, type RecordData } from "./values";

export type CrmRecord = {
  id: string;
  objectKey: string;
  data: RecordData;
  ownerId: string | null;
  owner: { id: string; name: string } | null;
  createdAt: string;
  updatedAt: string;
  source: string;
};

type Row = {
  id: string;
  data: RecordData;
  owner_id: string | null;
  owner_name: string | null;
  created_at: Date | string;
  updated_at: Date | string;
  source: string;
};

const iso = (d: Date | string) => (d instanceof Date ? d.toISOString() : new Date(d).toISOString());

export const toRecord = (obj: ObjectDef, r: Row): CrmRecord => ({
  id: r.id,
  objectKey: obj.key,
  data: r.data,
  ownerId: r.owner_id,
  owner: r.owner_id && r.owner_name ? { id: r.owner_id, name: r.owner_name } : null,
  createdAt: iso(r.created_at),
  updatedAt: iso(r.updated_at),
  source: r.source,
});

const SELECT = sql`select r.id, r.data, r.owner_id, u.name as owner_name, r.created_at, r.updated_at, r.source
  from records r left join users u on u.id = r.owner_id`;

export const recordInputSchema = z.object({
  data: z.record(z.string(), z.unknown()).default({}),
  ownerId: z.uuid().nullable().optional(),
});
export type RecordInput = z.input<typeof recordInputSchema>;

export type WriteOptions = {
  source?: string;
  unknown?: NormalizeOptions["unknown"];
  /** Set by upsertRecord so hooks can tell a re-submission from a direct edit. */
  upsert?: boolean;
};

// ---------- reads ----------

export type ListParams = ListQuery & { page?: number; pageSize?: number; viewId?: string | null };

export async function resolveListQuery(actor: Actor, params: ListParams): Promise<ListQuery> {
  let filters: ViewFilter[] = params.filters ?? [];
  let sort: ViewSort | null = params.sort ?? null;
  if (params.viewId) {
    const view = await getView(actor, params.viewId);
    filters = [...view.filters, ...filters];
    sort = sort ?? view.sort;
  }
  return { q: params.q, filters, sort };
}

export async function listRecords(actor: Actor, objectKey: string, params: ListParams) {
  const obj = await getObject(actor.workspaceId, objectKey);
  const query = await resolveListQuery(actor, params);
  const page = Math.max(1, params.page ?? 1);
  const pageSize = Math.min(200, Math.max(1, params.pageSize ?? 50));
  const access = await recordAccess(actor, obj);
  const where = buildWhere(actor, obj, query, access);
  const [rows, count] = await Promise.all([
    db.execute<Row>(sql`${SELECT} where ${where} order by ${buildOrder(obj, query.sort)} limit ${pageSize} offset ${(page - 1) * pageSize}`),
    countRecords(where),
  ]);
  // `locked`: the locked views constraining this actor (the UI shows a badge).
  return { records: [...rows].map((r) => toRecord(obj, r)), meta: { page, pageSize, ...count, ...(access.locked.length ? { locked: access.locked } : {}) } };
}

/** Exact counts up to this many rows; above it the total is the planner's estimate. */
export const EXACT_COUNT_LIMIT = 10_000;

/**
 * An exact count(*) over millions of rows costs hundreds of ms on every page, so the count stops at
 * EXACT_COUNT_LIMIT + 1. Past that, `total` is the planner estimate (never below the limit) and
 * `totalIsEstimate` is set.
 */
async function countRecords(where: SQL): Promise<{ total: number; totalIsEstimate?: true }> {
  const [{ n }] = await db.execute<{ n: number }>(sql`select count(*)::int as n from (select 1 from records r where ${where} limit ${EXACT_COUNT_LIMIT + 1}) s`);
  if (n <= EXACT_COUNT_LIMIT) return { total: n };
  const [plan] = await db.execute<{ "QUERY PLAN": [{ Plan: { "Plan Rows": number } }] }>(sql`explain (format json) select 1 from records r where ${where}`);
  const estimate = Math.round(plan["QUERY PLAN"][0].Plan["Plan Rows"]);
  return { total: Math.max(estimate, EXACT_COUNT_LIMIT + 1), totalIsEstimate: true };
}

async function loadRow(tx: DbOrTx, actor: Actor, obj: ObjectDef, id: string, lock = false): Promise<Row> {
  if (!z.uuid().safeParse(id).success) throw notFound("Record");
  const where = buildWhere(actor, obj, {}, await recordAccess(actor, obj));
  const rows = await tx.execute<Row>(
    lock
      ? sql`select r.id, r.data, r.owner_id, null as owner_name, r.created_at, r.updated_at, r.source from records r where ${where} and r.id = ${id} for update`
      : sql`${SELECT} where ${where} and r.id = ${id}`,
  );
  if (!rows[0]) throw notFound("Record");
  return rows[0];
}

export async function getRecord(actor: Actor, objectKey: string, id: string): Promise<CrmRecord> {
  const obj = await getObject(actor.workspaceId, objectKey);
  return toRecord(obj, await loadRow(db, actor, obj, id));
}

async function reload(tx: DbOrTx, obj: ObjectDef, id: string): Promise<CrmRecord> {
  const rows = await tx.execute<Row>(sql`${SELECT} where r.id = ${id}`);
  return toRecord(obj, rows[0]);
}

// ---------- ownership ----------

export async function assertOwnerAssignable(actor: Actor, ownerIds: (string | null | undefined)[]) {
  const wanted = [...new Set(ownerIds.filter((o): o is string => !!o))];
  if (!wanted.length) return;
  if (!can(actor, "records.reassign") && wanted.some((o) => o !== actor.userId)) throw forbidden("You can only assign records to yourself");
  const found = await assignableOwners(actor, wanted);
  if (found.size !== wanted.length) throw new AppError("validation_failed", "ownerId does not match a user in this workspace");
  if ([...found.values()].some((ok) => !ok)) throw forbidden("You can only assign records within your team");
}

/** Which of `ids` are users of this workspace (keys), and whether the actor's scope lets it assign to them (values). */
export async function assignableOwners(actor: Actor, ids: string[]): Promise<Map<string, boolean>> {
  if (!ids.length) return new Map();
  const scope = await scopeOf(actor);
  const rows = await db
    .select({ id: users.id, ok: sql<boolean>`${ownerScope(actor, scope, sql`${users.id}`)}` })
    .from(users)
    .where(and(eq(users.workspaceId, actor.workspaceId), inArray(users.id, ids)));
  return new Map(rows.map((r) => [r.id, !!r.ok]));
}

/** Owner for a new record: explicit, else the acting user. Agents always own what they create. */
export function defaultOwner(actor: Actor, requested: string | null | undefined): string | null {
  if (!can(actor, "records.reassign")) return actor.userId;
  return requested === undefined ? actor.userId : requested;
}

// ---------- writes ----------

function stageActivity(obj: ObjectDef, recordId: string, before: RecordData, after: RecordData): { activity: NewActivity; from: unknown; to: unknown } | null {
  const stage = stageField(obj);
  if (!stage || (before[stage.key] ?? null) === (after[stage.key] ?? null)) return null;
  const from = before[stage.key] ?? null;
  const to = after[stage.key] ?? null;
  return { activity: { recordId, type: "stage_changed", payload: { field: stage.key, from, to } }, from, to };
}

export async function createRecord(actor: Actor, objectKey: string, input: RecordInput, opts: WriteOptions = {}): Promise<CrmRecord> {
  assertCan(actor, "records.write");
  const obj = await getObject(actor.workspaceId, objectKey);
  const parsed = recordInputSchema.parse(input);
  const normalized = mergeData({}, normalizeData(obj, parsed.data, { unknown: opts.unknown ?? "reject", requireAll: true }));
  const requestedOwner = defaultOwner(actor, parsed.ownerId);
  await assertOwnerAssignable(actor, [requestedOwner]);
  const source = opts.source ?? actor.via;

  return db.transaction(async (tx) => {
    const scope: HookScope = { actor, obj, tx, source, upsert: !!opts.upsert };
    const draft: CreateRow = { index: 0, data: normalized, ownerId: requestedOwner, requestedOwnerId: parsed.ownerId };
    await runBeforeCreate(scope, [draft]);
    const data = mergeData({}, draft.data);
    const ownerId = draft.ownerId;
    const [row] = await tx
      .insert(records)
      .values({
        workspaceId: actor.workspaceId,
        objectId: obj.id,
        data,
        ownerId,
        searchText: buildSearchText(obj, data),
        createdBy: actor.userId,
        source,
      })
      .returning({ id: records.id });
    await claimKeys(tx, obj.id, row.id, extractKeys(obj, data));
    const extra = await runAfterWrite(scope, { created: [{ id: row.id, data, ownerId, before: null, changes: {} }], updated: [] });
    await logActivities(tx, actor, [{ recordId: row.id, type: "created", payload: { source } }, ...extra.activities]);
    const record = await reload(tx, obj, row.id);
    // Same transaction as the write: an event exists if and only if the change committed.
    await enqueueEvents(tx, actor.workspaceId, [{ type: "record.created", objectKey: obj.key, data: { record } }, ...extra.events]);
    return record;
  });
}

export async function updateRecord(actor: Actor, objectKey: string, id: string, input: RecordInput, opts: WriteOptions = {}): Promise<CrmRecord> {
  assertCan(actor, "records.write");
  const obj = await getObject(actor.workspaceId, objectKey);
  const parsed = recordInputSchema.parse(input);
  const patch = normalizeData(obj, parsed.data, { unknown: opts.unknown ?? "reject", requireAll: false });
  const ownerChange = parsed.ownerId !== undefined;
  if (ownerChange) {
    if (!can(actor, "records.reassign")) throw forbidden("You cannot reassign records");
    await assertOwnerAssignable(actor, [parsed.ownerId]);
  }

  return db.transaction(async (tx) => {
    const events: DomainEvent[] = [];
    const current = await loadRow(tx, actor, obj, id, true);
    const scope: HookScope = { actor, obj, tx, source: opts.source ?? actor.via, upsert: !!opts.upsert };
    const draft: UpdateRow = {
      index: 0,
      id,
      current: { data: current.data, ownerId: current.owner_id },
      patch,
      data: mergeData(current.data, patch),
      ownerId: ownerChange ? (parsed.ownerId ?? null) : current.owner_id,
      requestedOwnerId: parsed.ownerId,
    };
    await runBeforeUpdate(scope, [draft]);
    const next = mergeData({}, draft.data);
    for (const f of obj.fields) if (f.required && next[f.key] == null) throw new AppError("validation_failed", `${f.key} is required`, { fields: { [f.key]: "is required" } });
    const changes = diffData(current.data, next);
    const ownerChanged = draft.ownerId !== current.owner_id;
    const before = { data: current.data, ownerId: current.owner_id };
    if (!Object.keys(changes).length && !ownerChanged) {
      const extra = await runAfterWrite(scope, { created: [], updated: [{ id, data: next, ownerId: current.owner_id, before, changes: {} }] });
      await logActivities(tx, actor, extra.activities);
      await enqueueEvents(tx, actor.workspaceId, extra.events);
      return reload(tx, obj, id);
    }

    await syncKeys(tx, obj, id, current.data, next);
    await tx
      .update(records)
      .set({
        data: next,
        searchText: buildSearchText(obj, next),
        updatedAt: new Date(),
        ...(ownerChanged ? { ownerId: draft.ownerId } : {}),
      })
      .where(eq(records.id, id));

    const acts: NewActivity[] = [];
    const stage = stageActivity(obj, id, current.data, next);
    const fieldChanges = Object.fromEntries(Object.entries(changes).filter(([k]) => k !== stageField(obj)?.key));
    if (Object.keys(fieldChanges).length) acts.push({ recordId: id, type: "updated", payload: { changes: fieldChanges } });
    if (stage) acts.push(stage.activity);
    if (ownerChanged) acts.push({ recordId: id, type: "owner_changed", payload: { from: current.owner_id, to: draft.ownerId } });
    const extra = await runAfterWrite(scope, { created: [], updated: [{ id, data: next, ownerId: draft.ownerId, before, changes }] });
    await logActivities(tx, actor, [...acts, ...extra.activities]);

    events.push({ type: "record.updated", objectKey: obj.key, data: { recordId: id, changes } });
    if (stage) events.push({ type: "record.stage_changed", objectKey: obj.key, data: { recordId: id, from: stage.from, to: stage.to } });

    const record = await reload(tx, obj, id);
    // Attach the fresh record so consumers never need a follow-up GET; enqueued before commit.
    await enqueueEvents(tx, actor.workspaceId, [...events.map((e) => ({ ...e, data: { ...(e.data as object), record } })), ...extra.events]);
    return record;
  });
}

export async function deleteRecord(actor: Actor, objectKey: string, id: string) {
  assertCan(actor, "records.delete");
  const obj = await getObject(actor.workspaceId, objectKey);
  await db.transaction(async (tx) => {
    await loadRow(tx, actor, obj, id, true);
    await tx.update(records).set({ deletedAt: new Date() }).where(eq(records.id, id));
    // Free unique keys so the same email/phone can be captured again.
    await releaseKeys(tx, obj.id, id);
    await logActivities(tx, actor, [{ recordId: id, type: "deleted" }]);
    await enqueueEvents(tx, actor.workspaceId, [{ type: "record.deleted", objectKey: obj.key, data: { recordId: id, objectKey: obj.key } }]);
  });
}

/** Find the record matching any unique field in `data`, else create. */
export async function upsertRecord(actor: Actor, objectKey: string, input: RecordInput, opts: WriteOptions = {}): Promise<{ record: CrmRecord; created: boolean }> {
  const obj = await getObject(actor.workspaceId, objectKey);
  const parsed = recordInputSchema.parse(input);
  const normalized = normalizeData(obj, parsed.data, { unknown: opts.unknown ?? "reject", requireAll: false });
  const keys = extractKeys(obj, normalized);
  if (!keys.length) throw new AppError("validation_failed", `Upsert needs at least one unique field: ${obj.fields.filter((f) => f.isUnique).map((f) => f.key).join(", ") || "(none defined)"}`);

  const match = async () => [...(await findByKeys(db, obj.id, keys)).values()][0];
  const existing = await match();
  const writeOpts = { ...opts, upsert: true };
  if (existing) return { record: await updateRecord(actor, objectKey, existing, { data: normalized, ...ownerPatch(actor, parsed.ownerId) }, writeOpts), created: false };
  try {
    return { record: await createRecord(actor, objectKey, { data: normalized, ownerId: parsed.ownerId }, writeOpts), created: true };
  } catch (e) {
    // Lost a race with a concurrent insert of the same key: fall back to update.
    const raced = e instanceof AppError && e.code === "conflict" ? await match() : undefined;
    if (!raced) throw e;
    return { record: await updateRecord(actor, objectKey, raced, { data: normalized, ...ownerPatch(actor, parsed.ownerId) }, writeOpts), created: false };
  }
}

const ownerPatch = (actor: Actor, ownerId: string | null | undefined) => (ownerId !== undefined && can(actor, "records.reassign") ? { ownerId } : {});
