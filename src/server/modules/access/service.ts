/**
 * Record visibility (F1 team scope + F3 locked views). Every read and write path builds its WHERE from
 * `recordAccess` (one object) or `recordAccessAll` (cross-object: search, tasks), so REST, MCP, export,
 * search, tasks and activities all see the same rows.
 *
 *   visible = scope(own | team | all)  AND  (locked view 1 OR locked view 2 OR ...)
 *
 * - own:  owner_id = me
 * - team: owner_id = me, or the owner is a member of my team or of a team I lead
 * - all:  every record in the workspace
 * - Locked views assigned to the actor's role or team are mandatory filters. When several apply, a
 *   record matching ANY of them is visible (OR between views), always AND-ed with the scope.
 */
import { sql, type SQL } from "drizzle-orm";
import type { Actor } from "../../auth/actor";
import { db } from "../../db/client";
import { users, views, type RecordScope, type ViewFilter } from "../../db/schema";
import { listObjects, type ObjectDef } from "../metadata/service";
import { compileFilter } from "../records/filters";
import { getRoleDef } from "../roles/service";

/** Built only by recordAccess / recordAccessAll, then passed to buildWhere. Table alias must be `r`. */
export type RecordAccess = { readonly where: SQL; readonly locked: { id: string; name: string }[] };

export async function scopeOf(actor: Actor): Promise<RecordScope> {
  if (actor.via === "system") return "all";
  return actor.scope ?? (await getRoleDef(actor.workspaceId, actor.role)).recordScope;
}

export async function teamOf(actor: Actor): Promise<string | null> {
  if (actor.teamId !== undefined) return actor.teamId;
  if (!actor.userId) return null;
  const [row] = await db.execute<{ team_id: string | null }>(sql`select team_id from ${users} where id = ${actor.userId}`);
  return row?.team_id ?? null;
}

/**
 * Ownership condition on `column` (r.owner_id, tasks.assignee_id, u.id ...). Team membership is read
 * live from users/teams, so moving a user between teams takes effect on the next query.
 */
export function ownerScope(actor: Actor, scope: RecordScope, column: SQL): SQL {
  if (scope === "all") return sql`true`;
  if (!actor.userId) {
    // User-less actors (API keys): team scope means the key's team members; own scope sees nothing.
    if (scope === "team" && actor.teamId) return sql`${column} in (select m.id from users m where m.workspace_id = ${actor.workspaceId} and m.team_id = ${actor.teamId})`;
    return sql`false`;
  }
  if (scope === "own") return sql`${column} = ${actor.userId}`;
  return sql`(${column} = ${actor.userId} or ${column} in (
    select m.id from users m where m.workspace_id = ${actor.workspaceId} and m.team_id in (
      select t.id from teams t where t.workspace_id = ${actor.workspaceId} and t.lead_user_id = ${actor.userId}
      union all
      select me.team_id from users me where me.id = ${actor.userId} and me.team_id is not null)))`;
}

// ---------- locked views ----------

type LockedView = { id: string; name: string; objectId: string; filters: ViewFilter[]; roleKeys: string[]; teamIds: string[] };

/** Per-workspace cache of locked views (same TTL pattern as metadata/roles); view writes invalidate it. */
const lockedCache = new Map<string, { at: number; views: LockedView[] }>();
const CACHE_TTL_MS = 60_000;

export function invalidateLockedViews(workspaceId: string) {
  lockedCache.delete(workspaceId);
}

async function lockedViews(workspaceId: string): Promise<LockedView[]> {
  const hit = lockedCache.get(workspaceId);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.views;
  const rows = await db.execute<{ id: string; name: string; object_id: string; filters: ViewFilter[]; assigned_role_keys: string[]; assigned_team_ids: string[] }>(
    sql`select id, name, object_id, filters, assigned_role_keys, assigned_team_ids from ${views} where workspace_id = ${workspaceId} and locked`,
  );
  const list = [...rows].map((r) => ({ id: r.id, name: r.name, objectId: r.object_id, filters: r.filters, roleKeys: r.assigned_role_keys, teamIds: r.assigned_team_ids }));
  lockedCache.set(workspaceId, { at: Date.now(), views: list });
  return list;
}

/** Locked views that constrain this actor, optionally for one object. */
export async function lockedViewsFor(actor: Actor, objectId?: string): Promise<LockedView[]> {
  if (actor.via === "system") return [];
  const all = await lockedViews(actor.workspaceId);
  if (!all.length) return [];
  const team = await teamOf(actor);
  return all.filter((v) => (!objectId || v.objectId === objectId) && (v.roleKeys.includes(actor.role) || (!!team && v.teamIds.includes(team))));
}

/** One view's filters AND-ed. A view that no longer compiles (field deleted) denies instead of opening up. */
function viewCondition(obj: ObjectDef, view: LockedView): SQL {
  try {
    const parts = view.filters.map((f) => compileFilter(obj, f));
    return parts.length ? sql`(${sql.join(parts, sql` and `)})` : sql`true`;
  } catch {
    return sql`false`;
  }
}

const anyOf = (obj: ObjectDef, list: LockedView[]) => sql`(${sql.join(list.map((v) => viewCondition(obj, v)), sql` or `)})`;

/** Visibility for records of one object. */
export async function recordAccess(actor: Actor, obj: ObjectDef): Promise<RecordAccess> {
  const [scope, locked] = await Promise.all([scopeOf(actor), lockedViewsFor(actor, obj.id)]);
  const parts = [ownerScope(actor, scope, sql.raw("r.owner_id"))];
  if (locked.length) parts.push(anyOf(obj, locked));
  return { where: sql.join(parts, sql` and `), locked: locked.map((v) => ({ id: v.id, name: v.name })) };
}

/** Visibility across every object (search, tasks): locked views apply to their own object only. */
export async function recordAccessAll(actor: Actor): Promise<RecordAccess> {
  const [scope, locked] = await Promise.all([scopeOf(actor), lockedViewsFor(actor)]);
  const parts = [ownerScope(actor, scope, sql.raw("r.owner_id"))];
  if (locked.length) {
    const objects = await listObjects(actor.workspaceId);
    const lockedIds = [...new Set(locked.map((v) => v.objectId))];
    const branches = lockedIds.flatMap((id) => {
      const obj = objects.find((o) => o.id === id);
      return obj ? [sql`(r.object_id = ${id} and ${anyOf(obj, locked.filter((v) => v.objectId === id))})`] : [];
    });
    const unlocked = sql`r.object_id not in (${sql.join(lockedIds.map((id) => sql`${id}::uuid`), sql`, `)})`;
    parts.push(sql`(${sql.join([unlocked, ...branches], sql` or `)})`);
  }
  return { where: sql.join(parts, sql` and `), locked: locked.map((v) => ({ id: v.id, name: v.name })) };
}
