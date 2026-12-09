import { and, asc, eq, inArray, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import type { Actor } from "../../auth/actor";
import { can } from "../../auth/policy";
import { db } from "../../db/client";
import { teams, views } from "../../db/schema";
import { AppError, forbidden, notFound } from "../../lib/errors";
import { patchSchema } from "../../lib/zod";
import { invalidateLockedViews, teamOf } from "../access/service";
import { getObject, getObjectById } from "../metadata/service";
import { buildOrder, compileFilter, filtersSchema } from "../records/filters";
import { listRoleDefs } from "../roles/service";

export const viewInputSchema = z.object({
  name: z.string().min(1).max(80),
  layout: z.enum(["table", "board"]).default("table"),
  filters: filtersSchema.default([]),
  sort: z.object({ field: z.string(), dir: z.enum(["asc", "desc"]) }).nullable().default(null),
  columns: z.array(z.string()).nullable().default(null),
  shared: z.boolean().default(true),
  /** F3: the view appears for these roles / teams (needs views.manage_shared). */
  assignedRoleKeys: z.array(z.string().min(1).max(48)).max(50).default([]),
  assignedTeamIds: z.array(z.uuid()).max(200).default([]),
  /** F3: a locked view is a mandatory filter for the assigned roles / teams on every read path. */
  locked: z.boolean().default(false),
});
export type ViewInput = z.input<typeof viewInputSchema>;
export const viewPatchSchema = patchSchema(viewInputSchema);

type ViewRow = typeof views.$inferSelect;

const serialize = (v: ViewRow, objectKey: string) => ({
  id: v.id,
  objectKey,
  name: v.name,
  layout: v.layout,
  filters: v.filters,
  sort: v.sort,
  columns: v.columns,
  shared: v.shared,
  ownerId: v.ownerId,
  assignedRoleKeys: v.assignedRoleKeys,
  assignedTeamIds: v.assignedTeamIds,
  locked: v.locked,
  createdAt: v.createdAt,
});
export type View = ReturnType<typeof serialize>;

/** Shared views, my own, and views assigned to my role or team. */
async function visible(actor: Actor): Promise<SQL> {
  const team = await teamOf(actor);
  const conds: SQL[] = [eq(views.shared, true), sql`${actor.role} = any(${views.assignedRoleKeys})`];
  if (actor.userId) conds.push(eq(views.ownerId, actor.userId));
  if (team) conds.push(sql`${team}::uuid = any(${views.assignedTeamIds})`);
  return or(...conds)!;
}

/** Views assigned to my role or team. */
async function assignedToMe(actor: Actor): Promise<SQL> {
  const team = await teamOf(actor);
  const byRole = sql`${actor.role} = any(${views.assignedRoleKeys})`;
  return team ? or(byRole, sql`${team}::uuid = any(${views.assignedTeamIds})`)! : byRole;
}

export async function listViews(actor: Actor, objectKey: string): Promise<View[]> {
  const obj = await getObject(actor.workspaceId, objectKey);
  const rows = await db
    .select()
    .from(views)
    .where(and(eq(views.workspaceId, actor.workspaceId), eq(views.objectId, obj.id), await visible(actor)))
    .orderBy(asc(views.createdAt));
  return rows.map((v) => serialize(v, obj.key));
}

/** Every view assigned to the actor's role or team, across objects (sidebar). */
export async function listAssignedViews(actor: Actor): Promise<View[]> {
  const rows = await db
    .select()
    .from(views)
    .where(and(eq(views.workspaceId, actor.workspaceId), await assignedToMe(actor)))
    .orderBy(asc(views.createdAt));
  return Promise.all(rows.map(async (v) => serialize(v, (await getObjectById(actor.workspaceId, v.objectId)).key)));
}

export async function getView(actor: Actor, id: string): Promise<View> {
  if (!z.uuid().safeParse(id).success) throw notFound("View");
  const [row] = await db
    .select()
    .from(views)
    .where(and(eq(views.id, id), eq(views.workspaceId, actor.workspaceId), await visible(actor)));
  if (!row) throw notFound("View");
  const obj = await getObjectById(actor.workspaceId, row.objectId);
  return serialize(row, obj.key);
}

async function validateAgainstObject(actor: Actor, objectKey: string, input: z.output<typeof viewInputSchema>) {
  const obj = await getObject(actor.workspaceId, objectKey);
  input.filters.forEach((f) => compileFilter(obj, f));
  buildOrder(obj, input.sort);
  return obj;
}

function assertCanShare(actor: Actor, shared: boolean) {
  if (shared && !can(actor, "views.manage_shared")) throw forbidden("Only managers can create shared views");
}

const restricts = (v: { assignedRoleKeys: string[]; assignedTeamIds: string[]; locked: boolean }) => v.locked || v.assignedRoleKeys.length > 0 || v.assignedTeamIds.length > 0;

/** Assigning and locking need views.manage_shared; role keys and team ids must exist in this workspace. */
async function validateAssignment(actor: Actor, input: z.output<typeof viewInputSchema>) {
  if (!restricts(input)) return;
  if (!can(actor, "views.manage_shared")) throw forbidden("Only managers can assign or lock views");
  input.assignedRoleKeys = [...new Set(input.assignedRoleKeys)];
  input.assignedTeamIds = [...new Set(input.assignedTeamIds)];
  const roleKeys = new Set((await listRoleDefs(actor.workspaceId)).map((r) => r.key));
  const unknownRole = input.assignedRoleKeys.find((k) => !roleKeys.has(k));
  if (unknownRole) throw new AppError("validation_failed", `Unknown role '${unknownRole}'`, { fields: { assignedRoleKeys: "unknown role" } });
  if (input.assignedTeamIds.length) {
    const found = await db.select({ id: teams.id }).from(teams).where(and(eq(teams.workspaceId, actor.workspaceId), inArray(teams.id, input.assignedTeamIds)));
    if (found.length !== input.assignedTeamIds.length) throw new AppError("validation_failed", "Unknown team for this workspace", { fields: { assignedTeamIds: "unknown team" } });
  }
  if (input.locked && !input.assignedRoleKeys.length && !input.assignedTeamIds.length) {
    throw new AppError("validation_failed", "A locked view must be assigned to at least one role or team", { fields: { locked: "assign it first" } });
  }
}

export async function createView(actor: Actor, objectKey: string, input: ViewInput): Promise<View> {
  const parsed = viewInputSchema.parse(input);
  if (!can(actor, "views.manage_shared")) parsed.shared = false;
  const obj = await validateAgainstObject(actor, objectKey, parsed);
  await validateAssignment(actor, parsed);
  const [row] = await db
    .insert(views)
    .values({ workspaceId: actor.workspaceId, objectId: obj.id, ownerId: actor.userId, ...parsed })
    .returning();
  if (row.locked) invalidateLockedViews(actor.workspaceId);
  return serialize(row, obj.key);
}

/** Owners edit their own views; locked or assigned views are managed only by views.manage_shared holders. */
function assertCanEdit(actor: Actor, current: View) {
  if (can(actor, "views.manage_shared")) return;
  if (current.ownerId !== actor.userId || restricts(current)) throw forbidden();
}

export async function updateView(actor: Actor, id: string, input: z.input<typeof viewPatchSchema>): Promise<View> {
  const patch = viewPatchSchema.parse(input);
  const current = await getView(actor, id);
  assertCanEdit(actor, current);
  const parsed = viewInputSchema.parse({ ...current, ...patch });
  assertCanShare(actor, parsed.shared);
  await validateAgainstObject(actor, current.objectKey, parsed);
  await validateAssignment(actor, parsed);
  const [row] = await db.update(views).set(parsed).where(eq(views.id, id)).returning();
  invalidateLockedViews(actor.workspaceId);
  return serialize(row, current.objectKey);
}

export async function deleteView(actor: Actor, id: string) {
  const current = await getView(actor, id);
  assertCanEdit(actor, current);
  await db.delete(views).where(eq(views.id, id));
  invalidateLockedViews(actor.workspaceId);
}
