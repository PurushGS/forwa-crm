import { and, desc, eq, isNotNull, lt } from "drizzle-orm";
import type { Actor } from "../../auth/actor";
import { assertCan } from "../../auth/policy";
import { db } from "../../db/client";
import { apiKeys, exportLogs, type ExportStatus, users } from "../../db/schema";
import { notify } from "../notifications/service";

/** Exports above this many rows notify the workspace admins. Mutable for tests. */
export const exportAuditConfig = { largeExportRows: 10_000 };

const serialize = (e: typeof exportLogs.$inferSelect) => ({
  id: e.id,
  actorId: e.actorId,
  apiKeyId: e.apiKeyId,
  actorLabel: e.actorLabel,
  via: e.via,
  objectKey: e.objectKey,
  query: e.query,
  format: e.format,
  rowCount: e.rowCount,
  bytes: e.bytes,
  status: e.status,
  startedAt: e.startedAt.toISOString(),
  finishedAt: e.finishedAt?.toISOString() ?? null,
});
export type ExportLog = ReturnType<typeof serialize>;

/** Called once the export is authorized and its query validated, before the first byte is sent. */
export async function startExportLog(actor: Actor, objectKey: string, query: Record<string, unknown>, format = "csv"): Promise<string> {
  const [row] = await db
    .insert(exportLogs)
    .values({ workspaceId: actor.workspaceId, actorId: actor.userId, apiKeyId: actor.apiKeyId ?? null, actorLabel: actor.label, via: actor.via, objectKey, query, format })
    .returning({ id: exportLogs.id });
  return row.id;
}

/** Final status from the stream's close/cancel/error path. Large exports notify every admin. */
export async function finishExportLog(id: string, actor: Actor, out: { status: Exclude<ExportStatus, "started">; rowCount: number; bytes: number }) {
  await db.transaction(async (tx) => {
    const [row] = await tx
      .update(exportLogs)
      .set({ ...out, finishedAt: new Date() })
      .where(and(eq(exportLogs.id, id), eq(exportLogs.status, "started")))
      .returning();
    if (!row || row.rowCount <= exportAuditConfig.largeExportRows) return;
    // TODO(access merge): admins are role = 'admin' until roles become data.
    const admins = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.workspaceId, actor.workspaceId), eq(users.role, "admin"), eq(users.active, true)));
    const verb = row.status === "completed" ? "exported" : `${row.status} an export after`;
    await notify(
      tx,
      actor.workspaceId,
      admins.map((a) => ({
        userId: a.id,
        type: "export.large",
        title: `${row.actorLabel} ${verb} ${row.rowCount.toLocaleString("en-US")} ${row.objectKey} records`,
        body: "See Settings → Audit for the filters used.",
      })),
    );
  });
}

/** Audit is admin-only: gated on users.manage (the admin-only permission) until a dedicated one exists. */
export async function listExportLogs(actor: Actor, opts: { limit?: number; before?: string | null } = {}): Promise<ExportLog[]> {
  assertCan(actor, "users.manage");
  const limit = Math.min(200, Math.max(1, opts.limit ?? 50));
  const before = opts.before ? new Date(opts.before) : null;
  const rows = await db
    .select()
    .from(exportLogs)
    .where(and(eq(exportLogs.workspaceId, actor.workspaceId), before && !Number.isNaN(+before) ? lt(exportLogs.startedAt, before) : undefined))
    .orderBy(desc(exportLogs.startedAt))
    .limit(limit);
  return rows.map(serialize);
}

export type AuditEvent = {
  type: "export" | "api_key.created" | "api_key.revoked";
  at: string;
  actorLabel: string | null;
  summary: string;
  refId: string;
};

/**
 * One feed over the governance trail: exports, API key creation and revocation. Built from the
 * tables that already hold those facts, so there is nothing extra to write. Role changes join here
 * once roles are data.
 */
export async function listAuditEvents(actor: Actor, opts: { limit?: number } = {}): Promise<AuditEvent[]> {
  assertCan(actor, "users.manage");
  const limit = Math.min(200, Math.max(1, opts.limit ?? 50));
  const [exportsRows, created, revoked] = await Promise.all([
    listExportLogs(actor, { limit }),
    db
      .select({ k: apiKeys, by: users.name })
      .from(apiKeys)
      .leftJoin(users, eq(users.id, apiKeys.createdBy))
      .where(eq(apiKeys.workspaceId, actor.workspaceId))
      .orderBy(desc(apiKeys.createdAt))
      .limit(limit),
    db
      .select()
      .from(apiKeys)
      .where(and(eq(apiKeys.workspaceId, actor.workspaceId), isNotNull(apiKeys.revokedAt)))
      .orderBy(desc(apiKeys.revokedAt))
      .limit(limit),
  ]);
  const events: AuditEvent[] = [
    ...exportsRows.map((e) => ({
      type: "export" as const,
      at: e.startedAt,
      actorLabel: e.actorLabel,
      summary: `${e.status === "completed" ? "Exported" : `Export ${e.status},`} ${e.rowCount.toLocaleString("en-US")} ${e.objectKey} rows`,
      refId: e.id,
    })),
    ...created.map(({ k, by }) => ({ type: "api_key.created" as const, at: k.createdAt.toISOString(), actorLabel: by, summary: `Created ${k.kind} API key “${k.name}” (${k.role})`, refId: k.id })),
    ...revoked.map((k) => ({ type: "api_key.revoked" as const, at: k.revokedAt!.toISOString(), actorLabel: null, summary: `Revoked API key “${k.name}”`, refId: k.id })),
  ];
  return events.sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit);
}
