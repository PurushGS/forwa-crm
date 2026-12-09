import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import type { Actor } from "../../auth/actor";
import { can } from "../../auth/policy";
import type { ViewFilter, ViewSort } from "../../db/schema";
import { AppError, badRequest } from "../../lib/errors";
import { DEFAULT_TIME_ZONE, localDate, startOfLocalDay } from "../../lib/tz";
import type { FieldDef, ObjectDef } from "../metadata/service";
import { normalizeValue } from "./values";

export const FILTER_OPS = ["eq", "neq", "contains", "not_contains", "in", "nin", "gt", "gte", "lt", "lte", "is_empty", "not_empty", "due_today", "overdue"] as const;
export type FilterOp = (typeof FILTER_OPS)[number];

/** Ops that take no value. */
const VALUELESS: FilterOp[] = ["is_empty", "not_empty", "due_today", "overdue"];

/**
 * Relative date ops, resolved at query time in the caller's time zone (date and datetime fields only):
 *   overdue    datetime: before now;               date: before today
 *   due_today  datetime: from now to end of today; date: today
 * They partition the timeline, so "Overdue" and "Due today" never count the same record twice.
 */
export type FilterContext = { tz: string; now: Date };
const defaultContext = (): FilterContext => ({ tz: DEFAULT_TIME_ZONE, now: new Date() });

export const filterSchema = z.object({ field: z.string().min(1), op: z.enum(FILTER_OPS), value: z.unknown().optional() });
export const filtersSchema = z.array(filterSchema).max(50);

const SYSTEM_COLUMNS = {
  ownerId: sql.raw("r.owner_id"),
  createdAt: sql.raw("r.created_at"),
  updatedAt: sql.raw("r.updated_at"),
  source: sql.raw("r.source"),
} as const;
type SystemKey = keyof typeof SYSTEM_COLUMNS;
const isSystemKey = (k: string): k is SystemKey => Object.hasOwn(SYSTEM_COLUMNS, k);

/**
 * Resolve a filter/sort key. Data fields win over system column names (a lead's "source" field is the
 * Lead Source, not the import/API source); `$name` always means the system column.
 */
function resolveKey(obj: ObjectDef, key: string): { system: SystemKey } | { field: FieldDef } {
  if (key.startsWith("$") && isSystemKey(key.slice(1))) return { system: key.slice(1) as SystemKey };
  const field = obj.fields.find((f) => f.key === key);
  if (field) return { field };
  if (isSystemKey(key)) return { system: key };
  return { field: fieldOrThrow(obj, key) };
}

const NUMERIC: FieldDef["type"][] = ["number", "currency"];

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

function fieldOrThrow(obj: ObjectDef, key: string): FieldDef {
  // Field keys are only ever matched against metadata, never interpolated raw: this is the injection boundary.
  const field = obj.fields.find((f) => f.key === key);
  if (!field) throw badRequest(`Unknown filter field '${key}'`);
  return field;
}

const invalid = (msg: string) => new AppError("validation_failed", msg);

function asList(v: unknown, key: string): unknown[] {
  const list = Array.isArray(v) ? v : typeof v === "string" ? v.split(",") : [v];
  if (!list.length) throw invalid(`Filter on '${key}' needs at least one value`);
  return list;
}

const isUuid = (x: unknown) => z.uuid().safeParse(x).success;

function parseTime(key: string, x: unknown): number {
  const t = typeof x === "string" || typeof x === "number" ? new Date(x).getTime() : NaN;
  if (Number.isNaN(t)) throw invalid(`${key} must be a valid date`);
  return t;
}

/**
 * Timestamps are stored with microseconds but the API returns milliseconds, so a timestamp filter
 * matches the whole millisecond: `eq <returned createdAt>` finds that record. Ranges keep the index usable.
 */
function timeCondition(key: "createdAt" | "updatedAt", op: FilterOp, value: unknown): SQL {
  const col = SYSTEM_COLUMNS[key];
  const lo = (x: unknown) => sql`${new Date(parseTime(key, x)).toISOString()}::timestamptz`;
  const hi = (x: unknown) => sql`${new Date(parseTime(key, x) + 1).toISOString()}::timestamptz`;
  const within = (x: unknown) => sql`(${col} >= ${lo(x)} and ${col} < ${hi(x)})`;
  const anyOf = () => sql`(${sql.join(asList(value, key).map(within), sql` or `)})`;
  switch (op) {
    case "eq":
      return within(value);
    case "neq":
      return sql`not ${within(value)}`;
    case "in":
      return anyOf();
    case "nin":
      return sql`not ${anyOf()}`;
    case "gt":
      return sql`${col} >= ${hi(value)}`;
    case "gte":
      return sql`${col} >= ${lo(value)}`;
    case "lt":
      return sql`${col} < ${lo(value)}`;
    case "lte":
      return sql`${col} < ${hi(value)}`;
    case "is_empty":
      return sql`${col} is null`;
    case "not_empty":
      return sql`${col} is not null`;
    default:
      throw badRequest(`Operator '${op}' is not supported on '${key}'`);
  }
}

function systemCondition(key: SystemKey, op: FilterOp, value: unknown): SQL {
  if (key === "createdAt" || key === "updatedAt") return timeCondition(key, op, value);
  const col = SYSTEM_COLUMNS[key];
  const v = (x: unknown) => {
    if (key !== "ownerId") return sql`${String(x)}`;
    if (!isUuid(x)) throw invalid("ownerId must be a valid user id");
    return sql`${String(x)}::uuid`;
  };
  const list = () => sql.join(asList(value, key).map(v), sql`, `);
  switch (op) {
    case "eq":
      return sql`${col} = ${v(value)}`;
    case "neq":
      return sql`${col} is distinct from ${v(value)}`;
    case "in":
      return sql`${col} in (${list()})`;
    case "nin":
      return sql`${col} not in (${list()})`;
    case "gt":
      return sql`${col} > ${v(value)}`;
    case "gte":
      return sql`${col} >= ${v(value)}`;
    case "lt":
      return sql`${col} < ${v(value)}`;
    case "lte":
      return sql`${col} <= ${v(value)}`;
    case "is_empty":
      return sql`${col} is null`;
    case "not_empty":
      return sql`${col} is not null`;
    default:
      throw badRequest(`Operator '${op}' is not supported on '${key}'`);
  }
}

function optionArray(field: FieldDef, value: unknown): SQL {
  const single: FieldDef = { ...field, type: "select" };
  const values = asList(value, field.key).map((x) => sql`${String(normalizeValue(single, x))}`);
  return sql`array[${sql.join(values, sql`, `)}]::text[]`;
}

function relativeCondition(field: FieldDef, op: "due_today" | "overdue", ctx: FilterContext): SQL {
  // Stored values are canonical (date: YYYY-MM-DD, datetime: toISOString() in UTC), so text order is time order.
  const text = sql`(r.data->>${field.key})`;
  if (field.type === "date") {
    const today = localDate(ctx.tz, ctx.now);
    return op === "overdue" ? sql`${text} < ${today}` : sql`${text} = ${today}`;
  }
  if (field.type !== "datetime") throw badRequest(`Operator '${op}' needs a date or datetime field; '${field.key}' is ${field.type}`);
  const now = ctx.now.toISOString();
  if (op === "overdue") return sql`${text} < ${now}`;
  return sql`(${text} >= ${now} and ${text} < ${startOfLocalDay(ctx.tz, ctx.now, 1).toISOString()})`;
}

function fieldCondition(field: FieldDef, op: FilterOp, value: unknown, ctx: FilterContext): SQL {
  const key = field.key;
  if (op === "due_today" || op === "overdue") return relativeCondition(field, op, ctx);
  const text = sql`(r.data->>${key})`;
  const num = sql`(r.data->>${key})::numeric`;
  const norm = (x: unknown) => normalizeValue(field, x);
  const cmp = NUMERIC.includes(field.type) ? num : text;
  const cmpVal = (x: unknown) => (NUMERIC.includes(field.type) ? sql`${norm(x)}::numeric` : sql`${String(norm(x))}`);

  if (field.type === "multiselect") {
    switch (op) {
      case "eq":
      case "contains":
      case "in":
        return sql`(r.data->${key}) ?| ${optionArray(field, value)}`;
      case "neq":
      case "not_contains":
      case "nin":
        return sql`not coalesce((r.data->${key}) ?| ${optionArray(field, value)}, false)`;
    }
  }

  const list = () => sql.join(asList(value, key).map((x) => sql`${String(norm(x))}`), sql`, `);

  switch (op) {
    case "eq":
      // Stage equality hits records_stage_created_idx; that expression index needs the key as a literal
      // (keys are validated `[a-z][a-z0-9_]*`, so inlining is safe).
      if (field.type === "stage") return sql`(r.data->>${sql.raw(`'${key}'`)}) = ${String(norm(value))}`;
      // Containment hits the GIN (jsonb_path_ops) index.
      return sql`r.data @> ${JSON.stringify({ [key]: norm(value) })}::jsonb`;
    case "neq":
      return sql`not (r.data @> ${JSON.stringify({ [key]: norm(value) })}::jsonb)`;
    case "contains":
      return sql`${text} ilike ${`%${escapeLike(String(value ?? ""))}%`}`;
    case "not_contains":
      return sql`coalesce(${text}, '') not ilike ${`%${escapeLike(String(value ?? ""))}%`}`;
    case "in":
      return sql`${text} in (${list()})`;
    case "nin":
      return sql`coalesce(${text}, '') not in (${list()})`;
    case "gt":
      return sql`${cmp} > ${cmpVal(value)}`;
    case "gte":
      return sql`${cmp} >= ${cmpVal(value)}`;
    case "lt":
      return sql`${cmp} < ${cmpVal(value)}`;
    case "lte":
      return sql`${cmp} <= ${cmpVal(value)}`;
    case "is_empty":
      return sql`coalesce(${text}, '') = ''`;
    case "not_empty":
      return sql`coalesce(${text}, '') <> ''`;
  }
}

export function compileFilter(obj: ObjectDef, filter: ViewFilter, ctx: FilterContext = defaultContext()): SQL {
  const op = filter.op as FilterOp;
  if (!FILTER_OPS.includes(op)) throw badRequest(`Unknown operator '${filter.op}'`);
  if (!VALUELESS.includes(op) && (filter.value === undefined || filter.value === null)) {
    throw badRequest(`Filter on '${filter.field}' needs a value`);
  }
  const target = resolveKey(obj, filter.field);
  return "system" in target ? systemCondition(target.system, op, filter.value) : fieldCondition(target.field, op, filter.value, ctx);
}

export type ListQuery = {
  q?: string;
  filters?: ViewFilter[];
  sort?: ViewSort | null;
  /** IANA zone for relative date ops; default Asia/Kolkata. Validate with resolveTimeZone first. */
  tz?: string;
  /** Clock for relative date ops; tests pin it, everything else uses the current time. */
  now?: Date;
};

/** Full WHERE clause: tenant + object + soft delete + RBAC scope + search + filters. Table alias must be `r`. */
export function buildWhere(actor: Actor, obj: ObjectDef, query: ListQuery): SQL {
  const parts: SQL[] = [sql`r.workspace_id = ${actor.workspaceId}`, sql`r.object_id = ${obj.id}`, sql`r.deleted_at is null`];
  if (!can(actor, "records.read_all")) {
    parts.push(actor.userId ? sql`r.owner_id = ${actor.userId}` : sql`false`);
  }
  const q = query.q?.trim().toLowerCase();
  if (q) parts.push(searchCondition(q));
  const ctx: FilterContext = { tz: query.tz ?? DEFAULT_TIME_ZONE, now: query.now ?? new Date() };
  for (const f of query.filters ?? []) parts.push(compileFilter(obj, f, ctx));
  return sql.join(parts, sql` and `);
}

/** Below this length a substring match can't use the trigram index, so short terms match as a prefix. */
export const MIN_CONTAINS_LENGTH = 3;
export const SEARCH_PREFIX_LENGTH = 64;

/**
 * `q` (already lowercased) against search_text. 1–2 characters become a prefix range on
 * left(search_text, 64), served by the records_search_prefix_idx btree (text_pattern_ops operators).
 */
export function searchCondition(q: string): SQL {
  if (q.length >= MIN_CONTAINS_LENGTH) return sql`r.search_text ilike ${`%${escapeLike(q)}%`}`;
  const head = sql.raw(`left(r.search_text, ${SEARCH_PREFIX_LENGTH})`);
  const next = q.slice(0, -1) + String.fromCodePoint(q.codePointAt(q.length - 1)! + 1);
  return sql`(${head} ~>=~ ${q} and ${head} ~<~ ${next})`;
}

export function buildOrder(obj: ObjectDef, sort: ViewSort | null | undefined): SQL {
  // Matches records_list_idx (created_at desc, id desc; NULLS FIRST is the default for desc).
  if (!sort) return sql`r.created_at desc, r.id desc`;
  const dir = sort.dir === "asc" ? sql.raw("asc") : sql.raw("desc");
  const target = resolveKey(obj, sort.field);
  if ("system" in target) {
    // created_at/updated_at are NOT NULL: no NULLS clause, so the order matches the btree index.
    const nulls = target.system === "createdAt" || target.system === "updatedAt" ? sql.raw("") : sql.raw(" nulls last");
    return sql`${SYSTEM_COLUMNS[target.system]} ${dir}${nulls}, r.id ${dir}`;
  }
  const field = target.field;
  const expr = NUMERIC.includes(field.type) ? sql`(r.data->>${field.key})::numeric` : sql`lower(r.data->>${field.key})`;
  return sql`${expr} ${dir} nulls last, r.id desc`;
}

/** Parse `field:dir` query param. */
export function parseSort(raw: string | null | undefined): ViewSort | null {
  if (!raw) return null;
  const [field, dir] = raw.split(":");
  if (!field) return null;
  return { field, dir: dir === "asc" ? "asc" : "desc" };
}

export function parseFiltersParam(raw: string | null | undefined): ViewFilter[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw badRequest("filters must be a JSON array");
  }
  return filtersSchema.parse(parsed);
}
