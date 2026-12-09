import { and, asc, eq, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import type { Actor } from "../../auth/actor";
import { assertCan } from "../../auth/policy";
import { db } from "../../db/client";
import { records, tasks } from "../../db/schema";
import { forbidden, notFound } from "../../lib/errors";
import { patchSchema } from "../../lib/zod";
import { logActivities } from "../activities/log";
import { enqueueEvents } from "../events/outbox";
import { ownerScope, recordAccessAll, scopeOf } from "../access/service";
import { getObjectById } from "../metadata/service";
import { assertOwnerAssignable } from "../records/service";

export const taskInputSchema = z.object({
  title: z.string().min(1).max(300),
  notes: z.string().max(10_000).nullish(),
  dueAt: z.coerce.date().nullish(),
  assigneeId: z.uuid().nullish(),
  recordId: z.uuid().nullish(),
});
export const taskPatchSchema = patchSchema(taskInputSchema).extend({ status: z.enum(["open", "done"]).optional() });

type TaskRow = typeof tasks.$inferSelect;
const serialize = (t: TaskRow & { recordTitle?: string | null; objectKey?: string | null }) => ({
  id: t.id,
  title: t.title,
  notes: t.notes,
  dueAt: t.dueAt?.toISOString() ?? null,
  assigneeId: t.assigneeId,
  status: t.status,
  recordId: t.recordId,
  record: t.recordId ? { id: t.recordId, objectKey: t.objectKey ?? null, title: t.recordTitle ?? null } : null,
  createdAt: t.createdAt.toISOString(),
  completedAt: t.completedAt?.toISOString() ?? null,
});
export type Task = ReturnType<typeof serialize>;

export type TaskQuery = { assignee?: string | null; status?: "open" | "done" | null; recordId?: string | null };

/** Same visibility as the records list (scope + locked views), as a predicate on the joined `records` row. */
const recordVisible = async (actor: Actor): Promise<SQL> => {
  const access = await recordAccessAll(actor);
  return sql`exists (select 1 from records r where r.id = ${records.id} and ${access.where})`;
};

/** Tasks follow the role's scope on their assignee: own tasks, the team's tasks, or all. */
const assigneeScope = async (actor: Actor): Promise<SQL> => ownerScope(actor, await scopeOf(actor), sql`${tasks.assigneeId}`);

export async function listTasks(actor: Actor, q: TaskQuery): Promise<Task[]> {
  const where: SQL[] = [eq(tasks.workspaceId, actor.workspaceId), await assigneeScope(actor)];
  const assignee = q.assignee === "me" ? actor.userId : q.assignee;
  if (assignee) where.push(eq(tasks.assigneeId, assignee));
  if (q.status) where.push(eq(tasks.status, q.status));
  if (q.recordId) where.push(eq(tasks.recordId, q.recordId));
  const rows = await db
    .select({ t: tasks, data: records.data, objectId: records.objectId })
    .from(tasks)
    // Only join records the actor may see, in this workspace; otherwise the task shows no record title.
    .leftJoin(records, and(eq(records.id, tasks.recordId), eq(records.workspaceId, actor.workspaceId), sql`${records.deletedAt} is null`, await recordVisible(actor)))
    .where(and(...where))
    .orderBy(sql`${tasks.status} = 'done'`, asc(sql`coalesce(${tasks.dueAt}, 'infinity'::timestamptz)`), asc(tasks.createdAt))
    .limit(500);
  return Promise.all(
    rows.map(async ({ t, data, objectId }) => {
      if (!objectId) return serialize(t);
      const obj = await getObjectById(actor.workspaceId, objectId);
      return serialize({ ...t, objectKey: obj.key, recordTitle: (data?.[obj.primaryField] as string) ?? null });
    }),
  );
}

async function assertRecordVisible(actor: Actor, recordId: string) {
  const [row] = await db
    .select({ id: records.id })
    .from(records)
    .where(and(eq(records.id, recordId), eq(records.workspaceId, actor.workspaceId), sql`deleted_at is null`, await recordVisible(actor)));
  if (!row) throw notFound("Record");
}

export async function createTask(actor: Actor, input: z.input<typeof taskInputSchema>): Promise<Task> {
  assertCan(actor, "records.write");
  const parsed = taskInputSchema.parse(input);
  const assigneeId = parsed.assigneeId ?? actor.userId;
  await assertOwnerAssignable(actor, [assigneeId]);
  if (parsed.recordId) await assertRecordVisible(actor, parsed.recordId);
  const row = await db.transaction(async (tx) => {
    const [t] = await tx
      .insert(tasks)
      .values({ workspaceId: actor.workspaceId, title: parsed.title, notes: parsed.notes ?? null, dueAt: parsed.dueAt ?? null, assigneeId, recordId: parsed.recordId ?? null, createdBy: actor.userId })
      .returning();
    if (t.recordId) await logActivities(tx, actor, [{ recordId: t.recordId, type: "task", body: t.title, payload: { taskId: t.id, action: "created", dueAt: t.dueAt } }]);
    await enqueueEvents(tx, actor.workspaceId, [{ type: "task.created", data: { task: serialize(t) } }]);
    return t;
  });
  return serialize(row);
}

export async function updateTask(actor: Actor, id: string, input: z.input<typeof taskPatchSchema>): Promise<Task> {
  const parsed = taskPatchSchema.parse(input);
  const [current] = await db.select().from(tasks).where(and(eq(tasks.id, id), eq(tasks.workspaceId, actor.workspaceId)));
  if (!current) throw notFound("Task");
  const [inScope] = await db.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.id, id), await assigneeScope(actor)));
  if (!inScope) throw forbidden();
  if (parsed.assigneeId !== undefined) await assertOwnerAssignable(actor, [parsed.assigneeId]);
  if (parsed.recordId) await assertRecordVisible(actor, parsed.recordId);
  const completing = parsed.status === "done" && current.status !== "done";
  const row = await db.transaction(async (tx) => {
    const [t] = await tx
      .update(tasks)
      .set({
        ...parsed,
        completedAt: parsed.status === undefined ? current.completedAt : parsed.status === "done" ? (current.completedAt ?? new Date()) : null,
      })
      .where(eq(tasks.id, id))
      .returning();
    if (completing) {
      if (t.recordId) await logActivities(tx, actor, [{ recordId: t.recordId, type: "task", body: t.title, payload: { taskId: t.id, action: "completed" } }]);
      await enqueueEvents(tx, actor.workspaceId, [{ type: "task.completed", data: { task: serialize(t) } }]);
    }
    return t;
  });
  return serialize(row);
}
