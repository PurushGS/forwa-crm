import { and, count, desc, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import type { Actor } from "../../auth/actor";
import type { DbOrTx } from "../../db/client";
import { db } from "../../db/client";
import { notifications, objects, records } from "../../db/schema";

export type NewNotification = {
  userId: string | null | undefined;
  /** Dotted, feature-owned: "record.assigned", "record.re_enquiry"... */
  type: string;
  title: string;
  body?: string | null;
  recordId?: string | null;
};

/**
 * In-app notification for one or more users. Call with the caller's transaction so a notification
 * exists only if the change that caused it committed. Rows without a userId are skipped.
 */
export async function notify(tx: DbOrTx, workspaceId: string, items: NewNotification[]) {
  const rows = items
    .filter((n): n is NewNotification & { userId: string } => !!n.userId)
    .map((n) => ({ workspaceId, userId: n.userId, type: n.type, title: n.title, body: n.body ?? null, recordId: n.recordId ?? null }));
  for (let i = 0; i < rows.length; i += 1000) await tx.insert(notifications).values(rows.slice(i, i + 1000));
}

const serialize = (n: typeof notifications.$inferSelect, objectKey: string | null) => ({
  id: n.id,
  type: n.type,
  title: n.title,
  body: n.body,
  recordId: n.recordId,
  /** With recordId, enough to link to /o/{objectKey}/{recordId}. */
  objectKey,
  readAt: n.readAt?.toISOString() ?? null,
  createdAt: n.createdAt.toISOString(),
});
export type Notification = ReturnType<typeof serialize>;

const mine = (actor: Actor) => and(eq(notifications.workspaceId, actor.workspaceId), eq(notifications.userId, actor.userId!));

/** The acting user's notifications, newest first. API keys have no inbox and get an empty list. */
export async function listNotifications(actor: Actor, opts: { unread?: boolean; limit?: number } = {}): Promise<{ items: Notification[]; unread: number }> {
  if (!actor.userId) return { items: [], unread: 0 };
  const limit = Math.min(100, Math.max(1, opts.limit ?? 30));
  const [rows, [{ n }]] = await Promise.all([
    db
      .select({ n: notifications, objectKey: objects.key })
      .from(notifications)
      .leftJoin(records, eq(records.id, notifications.recordId))
      .leftJoin(objects, eq(objects.id, records.objectId))
      .where(and(mine(actor), opts.unread ? isNull(notifications.readAt) : undefined))
      .orderBy(desc(notifications.createdAt))
      .limit(limit),
    db.select({ n: count() }).from(notifications).where(and(mine(actor), isNull(notifications.readAt))),
  ]);
  return { items: rows.map((r) => serialize(r.n, r.objectKey)), unread: n };
}

export const markReadSchema = z.union([z.object({ ids: z.array(z.uuid()).min(1).max(500) }), z.object({ all: z.literal(true) })]);

export async function markNotificationsRead(actor: Actor, input: z.input<typeof markReadSchema>): Promise<{ updated: number }> {
  if (!actor.userId) return { updated: 0 };
  const parsed = markReadSchema.parse(input);
  const rows = await db
    .update(notifications)
    .set({ readAt: new Date() })
    .where(and(mine(actor), isNull(notifications.readAt), "ids" in parsed ? inArray(notifications.id, parsed.ids) : undefined))
    .returning({ id: notifications.id });
  return { updated: rows.length };
}
