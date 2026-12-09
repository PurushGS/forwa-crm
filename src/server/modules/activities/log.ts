import type { Actor } from "../../auth/actor";
import type { DbOrTx } from "../../db/client";
import { activities, type ActivityType } from "../../db/schema";

export type NewActivity = {
  recordId: string;
  type: ActivityType;
  body?: string | null;
  payload?: Record<string, unknown>;
};

/** Insert timeline/audit entries inside the caller's transaction. */
export async function logActivities(tx: DbOrTx, actor: Actor, items: NewActivity[]) {
  const inserted: (typeof activities.$inferSelect)[] = [];
  for (let i = 0; i < items.length; i += 1000) {
    const rows = await tx.insert(activities).values(
      items.slice(i, i + 1000).map((a) => ({
        workspaceId: actor.workspaceId,
        recordId: a.recordId,
        type: a.type,
        actorId: actor.userId,
        actorLabel: actor.label,
        apiKeyId: actor.apiKeyId ?? null,
        body: a.body ?? null,
        payload: a.payload ?? {},
      })),
    ).returning();
    inserted.push(...rows);
  }
  return inserted;
}
