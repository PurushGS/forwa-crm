import { and, desc, eq, isNull, lt, or, sql } from "drizzle-orm";
import { z } from "zod";
import type { Actor } from "../../auth/actor";
import { assertCan } from "../../auth/policy";
import { db } from "../../db/client";
import { API_KEY_KINDS, apiKeys, type ApiKeyKind, ROLES, type Role, teams } from "../../db/schema";
import { randomToken, sha256 } from "../../lib/crypto";
import { AppError, notFound } from "../../lib/errors";
import { patchSchema } from "../../lib/zod";

export const KEY_PREFIX = "crm_";
/** Default record writes per hour for ai_agent keys, to stop a runaway agent. */
export const AI_AGENT_DEFAULT_WRITE_BUDGET = 1000;

const serialize = (k: typeof apiKeys.$inferSelect) => ({
  id: k.id,
  name: k.name,
  prefix: k.prefix,
  role: k.role,
  kind: k.kind,
  teamId: k.teamId,
  writeBudgetPerHour: k.writeBudgetPerHour,
  lastUsedAt: k.lastUsedAt?.toISOString() ?? null,
  revokedAt: k.revokedAt?.toISOString() ?? null,
  createdAt: k.createdAt.toISOString(),
});
export type ApiKey = ReturnType<typeof serialize>;

export const apiKeyInputSchema = z.object({
  name: z.string().min(1).max(80),
  role: z.enum(ROLES).default("admin"),
  kind: z.enum(API_KEY_KINDS).default("user"),
  /** Scope the key like a member of this team (enforced by team visibility). */
  teamId: z.uuid().nullable().default(null),
  /** Max record writes per hour; null = unlimited. ai_agent keys get 1,000 when omitted. */
  writeBudgetPerHour: z.number().int().min(1).max(1_000_000).nullable().optional(),
});
export const apiKeyPatchSchema = patchSchema(apiKeyInputSchema.pick({ name: true, teamId: true, writeBudgetPerHour: true }));

async function assertTeam(workspaceId: string, teamId: string | null | undefined) {
  if (!teamId) return;
  const [row] = await db.select({ id: teams.id }).from(teams).where(and(eq(teams.workspaceId, workspaceId), eq(teams.id, teamId)));
  if (!row) throw new AppError("validation_failed", "Unknown team id for this workspace");
}

/** ai_agent keys always have a budget; other kinds are unlimited unless one is set. */
const budgetFor = (kind: ApiKeyKind, given: number | null | undefined) => given ?? (kind === "ai_agent" ? AI_AGENT_DEFAULT_WRITE_BUDGET : null);

export async function listApiKeys(actor: Actor): Promise<ApiKey[]> {
  assertCan(actor, "integrations.manage");
  const rows = await db.select().from(apiKeys).where(eq(apiKeys.workspaceId, actor.workspaceId)).orderBy(desc(apiKeys.createdAt));
  return rows.map(serialize);
}

/** The plaintext key is returned exactly once; only its sha256 is stored. */
export async function createApiKey(actor: Actor, input: z.input<typeof apiKeyInputSchema>): Promise<ApiKey & { key: string }> {
  assertCan(actor, "integrations.manage");
  const parsed = apiKeyInputSchema.parse(input);
  await assertTeam(actor.workspaceId, parsed.teamId);
  const prefix = randomToken(6).replace(/[-_]/g, "x").slice(0, 8);
  const key = `${KEY_PREFIX}${prefix}_${randomToken(24)}`;
  const [row] = await db
    .insert(apiKeys)
    .values({
      workspaceId: actor.workspaceId,
      name: parsed.name,
      role: parsed.role,
      kind: parsed.kind,
      teamId: parsed.teamId,
      writeBudgetPerHour: budgetFor(parsed.kind, parsed.writeBudgetPerHour),
      prefix,
      hash: sha256(key),
      createdBy: actor.userId,
    })
    .returning();
  return { ...serialize(row), key };
}

/** Rename, re-scope or change the write budget. Kind and role are fixed at creation. */
export async function updateApiKey(actor: Actor, id: string, input: z.input<typeof apiKeyPatchSchema>): Promise<ApiKey> {
  assertCan(actor, "integrations.manage");
  const parsed = apiKeyPatchSchema.parse(input);
  await assertTeam(actor.workspaceId, parsed.teamId);
  const [current] = z.uuid().safeParse(id).success ? await db.select().from(apiKeys).where(and(eq(apiKeys.id, id), eq(apiKeys.workspaceId, actor.workspaceId))) : [];
  if (!current) throw notFound("API key");
  const set = {
    ...(parsed.name !== undefined ? { name: parsed.name } : {}),
    ...(parsed.teamId !== undefined ? { teamId: parsed.teamId } : {}),
    ...(parsed.writeBudgetPerHour !== undefined ? { writeBudgetPerHour: budgetFor(current.kind, parsed.writeBudgetPerHour) } : {}),
  };
  if (!Object.keys(set).length) return serialize(current);
  const [row] = await db.update(apiKeys).set(set).where(eq(apiKeys.id, id)).returning();
  return serialize(row);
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

export type ResolvedApiKey = { id: string; workspaceId: string; role: Role; name: string; kind: ApiKeyKind; teamId: string | null; createdBy: string | null };

export async function resolveApiKey(key: string): Promise<ResolvedApiKey | null> {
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
  return { id: row.id, workspaceId: row.workspaceId, role: row.role, name: row.name, kind: row.kind, teamId: row.teamId, createdBy: row.createdBy };
}
