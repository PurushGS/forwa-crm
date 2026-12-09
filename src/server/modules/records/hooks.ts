/**
 * Record hooks: feature logic that runs inside the record write transaction.
 *
 * Every write path calls them: createRecord, updateRecord (and upsertRecord through both), and
 * bulkWrite, which serves the bulk API, CSV/Sheets imports, array webhook payloads and MCP
 * bulk_upsert. Single-record webhooks and MCP create/update go through the service functions.
 *
 * Hooks are batch-first. Each phase receives every row of the write at once (a single create or
 * update is a batch of one), so a hook needing data, such as the next round-robin owner, runs one
 * query per batch rather than per row. A 1,000-row import calls each hook once per phase.
 *
 * Phases, in order:
 *   mapInput(obj, input)     raw caller input -> input, before validation (sync, pure; aliases only)
 *   beforeCreate(ctx, rows)  mutate row.data / row.ownerId, or ctx.reject(row, error)
 *   beforeUpdate(ctx, rows)  mutate row.data (the merged next state) / row.ownerId, or reject
 *   afterWrite(ctx, written) return extra activities / domain events, logged in the same tx
 *
 * Rules:
 * - Hooks are trusted server code. Values they write must already be canonical (as normalizeData
 *   would produce); owners they set are not re-checked against RBAC. Setting a key to null clears it.
 * - ctx.reject fails that row only: a single write throws the AppError, a bulk write reports the row
 *   in `errors` and carries on. Throwing aborts the whole write (rolls back the batch).
 * - Required-field validation runs before beforeCreate, so hooks only see rows that will be written.
 * - Don't change unique fields (email, phone) in beforeUpdate; dedupe keys are derived from them.
 * - Register in hooks.registry.ts (one import line per feature). Lower `order` runs first.
 */
import type { Actor } from "../../auth/actor";
import type { Tx } from "../../db/client";
import { AppError } from "../../lib/errors";
import type { NewActivity } from "../activities/log";
import type { DomainEvent } from "../events/outbox";
import type { ObjectDef } from "../metadata/service";
import type { RecordData } from "./values";

export type HookContext = {
  actor: Actor;
  obj: ObjectDef;
  tx: Tx;
  /** `source` stamped on the write: ui, api_key, webhook, mcp, import:csv, seed... */
  source: string;
  /** True when rows came from an upsert match (PUT, bulk upsert, import, webhook), not a direct create/PATCH. */
  upsert: boolean;
  /** Fail one row. Single writes throw it; bulk writes report it per row and skip the row. */
  reject: (row: { index: number }, error: AppError | string) => void;
};

export type CreateRow = {
  /** Position in the caller's input (bulk) or 0. */
  index: number;
  data: RecordData;
  ownerId: string | null;
  /** The ownerId the caller sent: undefined = not given (ownerId above is then the default). */
  requestedOwnerId: string | null | undefined;
};

export type UpdateRow = {
  index: number;
  id: string;
  current: { data: RecordData; ownerId: string | null };
  /** Normalized fields sent by the caller. */
  patch: RecordData;
  /** Next state (current merged with patch); mutate it. */
  data: RecordData;
  ownerId: string | null;
  requestedOwnerId: string | null | undefined;
};

export type WrittenRecord = {
  id: string;
  data: RecordData;
  ownerId: string | null;
  /** Present for updates; null for creates. */
  before: { data: RecordData; ownerId: string | null } | null;
  changes: Record<string, { from: unknown; to: unknown }>;
};

export type AfterWriteResult = { activities?: NewActivity[]; events?: DomainEvent[] } | void;

export type RecordHook = {
  name: string;
  /** Object keys this hook applies to; omit for all objects. */
  objects?: string[];
  /** Lower runs first. Default 100. */
  order?: number;
  /**
   * Rewrite raw input before validation, e.g. accept `utmSource` / `utm: {source}` as aliases of a
   * field. Runs inside normalizeData, so every write path (REST, MCP, webhook, import) gets it. Must be
   * pure and idempotent (input may be normalized twice); return a new object, never mutate `input`.
   */
  mapInput?: (obj: ObjectDef, input: RecordData) => RecordData;
  beforeCreate?: (ctx: HookContext, rows: CreateRow[]) => Promise<void> | void;
  beforeUpdate?: (ctx: HookContext, rows: UpdateRow[]) => Promise<void> | void;
  /** `created` and `updated` hold rows actually written; unchanged upsert matches are in `updated` with empty `changes`. */
  afterWrite?: (ctx: Omit<HookContext, "reject">, written: { created: WrittenRecord[]; updated: WrittenRecord[] }) => Promise<AfterWriteResult> | AfterWriteResult;
};

const registry: RecordHook[] = [];

/** Add a hook; returns an unregister function (for tests). */
export function registerRecordHook(hook: RecordHook): () => void {
  if (registry.some((h) => h.name === hook.name)) throw new Error(`Record hook '${hook.name}' is already registered`);
  registry.push(hook);
  registry.sort((a, b) => (a.order ?? 100) - (b.order ?? 100));
  return () => {
    const i = registry.indexOf(hook);
    if (i >= 0) registry.splice(i, 1);
  };
}

export const hooksFor = (obj: ObjectDef) => registry.filter((h) => !h.objects || h.objects.includes(obj.key));

/** Apply every mapInput hook for `obj` to raw input (see RecordHook.mapInput). */
export function mapInput(obj: ObjectDef, input: RecordData): RecordData {
  let out = input;
  for (const hook of hooksFor(obj)) if (hook.mapInput) out = hook.mapInput(obj, out);
  return out;
}

export type HookScope = Omit<HookContext, "reject"> & { onReject?: (index: number, error: AppError) => void };

const toAppError = (e: AppError | string) => (typeof e === "string" ? new AppError("validation_failed", e) : e);

/** Runs a before-phase; returns the rows no hook rejected. Without onReject a rejection throws. */
async function runBefore<R extends { index: number }>(scope: HookScope, rows: R[], pick: (h: RecordHook) => ((ctx: HookContext, rows: R[]) => Promise<void> | void) | undefined): Promise<R[]> {
  let live = rows;
  for (const hook of hooksFor(scope.obj)) {
    const fn = pick(hook);
    if (!fn || !live.length) continue;
    const rejected = new Set<number>();
    const { onReject, ...base } = scope;
    const ctx: HookContext = {
      ...base,
      reject: (row, error) => {
        const err = toAppError(error);
        if (!onReject) throw err;
        if (!rejected.has(row.index)) onReject(row.index, err);
        rejected.add(row.index);
      },
    };
    await fn(ctx, live);
    if (rejected.size) live = live.filter((r) => !rejected.has(r.index));
  }
  return live;
}

export const runBeforeCreate = (scope: HookScope, rows: CreateRow[]) => runBefore(scope, rows, (h) => h.beforeCreate);
export const runBeforeUpdate = (scope: HookScope, rows: UpdateRow[]) => runBefore(scope, rows, (h) => h.beforeUpdate);

export async function runAfterWrite(scope: HookScope, written: { created: WrittenRecord[]; updated: WrittenRecord[] }): Promise<{ activities: NewActivity[]; events: DomainEvent[] }> {
  const out = { activities: [] as NewActivity[], events: [] as DomainEvent[] };
  if (!written.created.length && !written.updated.length) return out;
  const ctx = { actor: scope.actor, obj: scope.obj, tx: scope.tx, source: scope.source, upsert: scope.upsert };
  for (const hook of hooksFor(scope.obj)) {
    const res = hook.afterWrite ? await hook.afterWrite(ctx, written) : undefined;
    if (res?.activities) out.activities.push(...res.activities);
    if (res?.events) out.events.push(...res.events);
  }
  return out;
}
