import { and, asc, eq, or } from "drizzle-orm";
import { z } from "zod";
import type { Actor } from "../../auth/actor";
import { can } from "../../auth/policy";
import { db } from "../../db/client";
import { views } from "../../db/schema";
import { forbidden, notFound } from "../../lib/errors";
import { patchSchema } from "../../lib/zod";
import { getObject, getObjectById } from "../metadata/service";
import { buildOrder, compileFilter, filtersSchema } from "../records/filters";

export const viewInputSchema = z.object({
  name: z.string().min(1).max(80),
  layout: z.enum(["table", "board"]).default("table"),
  filters: filtersSchema.default([]),
  sort: z.object({ field: z.string(), dir: z.enum(["asc", "desc"]) }).nullable().default(null),
  columns: z.array(z.string()).nullable().default(null),
  shared: z.boolean().default(true),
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
  createdAt: v.createdAt,
});
export type View = ReturnType<typeof serialize>;

const visible = (actor: Actor) => (actor.userId ? or(eq(views.shared, true), eq(views.ownerId, actor.userId)) : eq(views.shared, true));

export async function listViews(actor: Actor, objectKey: string): Promise<View[]> {
  const obj = await getObject(actor.workspaceId, objectKey);
  const rows = await db
    .select()
    .from(views)
    .where(and(eq(views.workspaceId, actor.workspaceId), eq(views.objectId, obj.id), visible(actor)))
    .orderBy(asc(views.createdAt));
  return rows.map((v) => serialize(v, obj.key));
}

export async function getView(actor: Actor, id: string): Promise<View> {
  const [row] = await db
    .select()
    .from(views)
    .where(and(eq(views.id, id), eq(views.workspaceId, actor.workspaceId), visible(actor)));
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

export async function createView(actor: Actor, objectKey: string, input: ViewInput): Promise<View> {
  const parsed = viewInputSchema.parse(input);
  if (!can(actor, "views.manage_shared")) parsed.shared = false;
  const obj = await validateAgainstObject(actor, objectKey, parsed);
  const [row] = await db
    .insert(views)
    .values({ workspaceId: actor.workspaceId, objectId: obj.id, ownerId: actor.userId, ...parsed })
    .returning();
  return serialize(row, obj.key);
}

export async function updateView(actor: Actor, id: string, input: z.input<typeof viewPatchSchema>): Promise<View> {
  const patch = viewPatchSchema.parse(input);
  const current = await getView(actor, id);
  if (current.ownerId !== actor.userId && !can(actor, "views.manage_shared")) throw forbidden();
  const parsed = viewInputSchema.parse({ ...current, ...patch });
  assertCanShare(actor, parsed.shared);
  await validateAgainstObject(actor, current.objectKey, parsed);
  const [row] = await db.update(views).set(parsed).where(eq(views.id, id)).returning();
  return serialize(row, current.objectKey);
}

export async function deleteView(actor: Actor, id: string) {
  const current = await getView(actor, id);
  if (current.ownerId !== actor.userId && !can(actor, "views.manage_shared")) throw forbidden();
  await db.delete(views).where(eq(views.id, id));
}
