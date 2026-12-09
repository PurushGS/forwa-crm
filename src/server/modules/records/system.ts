/**
 * System-flagged record writes: server-maintained, read-only fields (first_touch_at, ...).
 *
 * Unlike updateRecord these skip hooks, RBAC, the "updated" activity and record.updated events, so
 * bookkeeping never shows up in the audit diff or spams subscribers. Only use it for fields marked
 * readOnly, and never for searchable or unique fields (search_text and record_keys are not touched).
 */
import { sql } from "drizzle-orm";
import type { Tx } from "../../db/client";
import type { RecordData } from "./values";

export type SystemRow = { id: string; data: RecordData; ownerId: string | null; createdAt: Date };

/** Lock a live record for a system update in the caller's transaction. */
export async function lockForSystemUpdate(tx: Tx, workspaceId: string, id: string): Promise<SystemRow | null> {
  const [row] = await tx.execute<{ id: string; data: RecordData; owner_id: string | null; created_at: Date | string }>(
    sql`select id, data, owner_id, created_at from records where id = ${id} and workspace_id = ${workspaceId} and deleted_at is null for update`,
  );
  return row ? { id: row.id, data: row.data, ownerId: row.owner_id, createdAt: new Date(row.created_at) } : null;
}

/** Merge canonical values into data (top-level keys) and bump updated_at. */
export async function applySystemPatch(tx: Tx, id: string, patch: RecordData) {
  if (!Object.keys(patch).length) return;
  await tx.execute(sql`update records set data = data || ${JSON.stringify(patch)}::jsonb, updated_at = now() where id = ${id}`);
}
