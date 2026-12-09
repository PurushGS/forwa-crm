import { and, desc, eq, isNull, lt, or, sql } from "drizzle-orm";
import { z } from "zod";
import type { Actor } from "../../auth/actor";
import { assertCan } from "../../auth/policy";
import { db } from "../../db/client";
import { apiKeys, type Role } from "../../db/schema";
import { randomToken, sha256 } from "../../lib/crypto";
import { notFound } from "../../lib/errors";
import { assertRoleExists } from "../roles/service";

export const KEY_PREFIX = "crm_";

const serialize = (k: typeof apiKeys.$inferSelect) => ({
  id: k.id,
  name: k.name,
  prefix: k.prefix,
  role: k.role,
  lastUsedAt: k.lastUsedAt?.toISOString() ?? null,
  revokedAt: k.revokedAt?.toISOString() ?? null,
  createdAt: k.createdAt.toISOString(),
});
export type ApiKey = ReturnType<typeof serialize>;

export const apiKeyInputSchema = z.object({ name: z.string().min(1).max(80), role: z.string().min(1).max(48).default("admin") });

export async function listApiKeys(actor: Actor): Promise<ApiKey[]> {
  assertCan(actor, "integrations.manage");
  const rows = await db.select().from(apiKeys).where(eq(apiKeys.workspaceId, actor.workspaceId)).orderBy(desc(apiKeys.createdAt));
  return rows.map(serialize);
}

/** The plaintext key is returned exactly once; only its sha256 is stored. */
export async function createApiKey(actor: Actor, input: z.input<typeof apiKeyInputSchema>): Promise<ApiKey & { key: string }> {
  assertCan(actor, "integrations.manage");
  const parsed = apiKeyInputSchema.parse(input);
  await assertRoleExists(actor.workspaceId, parsed.role);
  const prefix = randomToken(6).replace(/[-_]/g, "x").slice(0, 8);
  const key = `${KEY_PREFIX}${prefix}_${randomToken(24)}`;
  const [row] = await db
    .insert(apiKeys)
    .values({ workspaceId: actor.workspaceId, name: parsed.name, role: parsed.role, prefix, hash: sha256(key), createdBy: actor.userId })
    .returning();
  return { ...serialize(row), key };
}

export async function revokeApiKey(actor: Actor, id: string) {
  assertCan(actor, "integrations.manage");
  const rows = await db
    .update(apiKeys)
    .set({ revokedAt: new Date() })
    .where(and(eq(apiKeys.id, id), eq(apiKeys.workspaceId, actor.workspaceId)))
    .returning({ id: apiKeys.id });
  if (!rows.length) throw notFound("API key");
}

export async function resolveApiKey(key: string): Promise<{ id: string; workspaceId: string; role: Role; name: string; createdBy: string | null } | null> {
  if (!key.startsWith(KEY_PREFIX)) return null;
  const [row] = await db
    .select()
    .from(apiKeys)
    .where(and(eq(apiKeys.hash, sha256(key)), isNull(apiKeys.revokedAt)));
  if (!row) return null;
  // Throttle the bookkeeping write to once a minute per key.
  void db
    .update(apiKeys)
    .set({ lastUsedAt: new Date() })
    .where(and(eq(apiKeys.id, row.id), or(isNull(apiKeys.lastUsedAt), lt(apiKeys.lastUsedAt, sql`now() - interval '1 minute'`))))
    .catch(() => {});
  return { id: row.id, workspaceId: row.workspaceId, role: row.role, name: row.name, createdBy: row.createdBy };
}
