import { sql } from "drizzle-orm";
import type { Actor } from "../../auth/actor";
import { can } from "../../auth/policy";
import { db } from "../../db/client";
import { listObjects } from "../metadata/service";
import { searchCondition } from "../records/filters";

export type SearchHit = { id: string; objectKey: string; objectLabel: string; title: string; subtitle: string };

/** Cross-object quick search over search_text (trigram index; 2-char terms use the prefix index). */
export async function searchRecords(actor: Actor, q: string, limit = 20): Promise<SearchHit[]> {
  const term = q.trim().toLowerCase();
  if (term.length < 2) return [];
  const objects = await listObjects(actor.workspaceId);
  const scope = can(actor, "records.read_all") ? sql`true` : actor.userId ? sql`r.owner_id = ${actor.userId}` : sql`false`;
  const rows = await db.execute<{ id: string; object_id: string; data: Record<string, unknown> }>(sql`
    select r.id, r.object_id, r.data from records r
    where r.workspace_id = ${actor.workspaceId} and r.deleted_at is null and ${scope}
      and ${searchCondition(term)}
    order by r.updated_at desc
    limit ${Math.min(limit, 50)}`);
  return [...rows].flatMap((r) => {
    const obj = objects.find((o) => o.id === r.object_id);
    if (!obj) return [];
    const subtitleField = obj.fields.find((f) => f.key !== obj.primaryField && ["email", "phone"].includes(f.type) && r.data[f.key]);
    return [
      {
        id: r.id,
        objectKey: obj.key,
        objectLabel: obj.label,
        title: String(r.data[obj.primaryField] ?? "(untitled)"),
        subtitle: subtitleField ? String(r.data[subtitleField.key]) : "",
      },
    ];
  });
}
