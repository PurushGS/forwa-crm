import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import type { Actor } from "../../auth/actor";
import { assertCan, DEFAULT_ROLES, PERMISSIONS, type Permission } from "../../auth/policy";
import { db, type DbOrTx } from "../../db/client";
import { apiKeys, RECORD_SCOPES, roles, users, type RecordScope } from "../../db/schema";
import { AppError, notFound } from "../../lib/errors";
import { patchSchema } from "../../lib/zod";

export type RoleDef = { key: string; name: string; permissions: Permission[]; recordScope: RecordScope; isSystem: boolean };

/**
 * Per-workspace role cache, same pattern as the metadata cache: every request resolves its actor's
 * permissions from here, role edits invalidate it. In-process with a TTL, so another app instance
 * picks up an edit within CACHE_TTL_MS (no Redis in v0.1.1, see docs/HANDOFF.md "Decisions").
 */
const cache = new Map<string, { at: number; roles: RoleDef[] }>();
const CACHE_TTL_MS = 60_000;

export function invalidateRoles(workspaceId: string) {
  cache.delete(workspaceId);
}

const isPermission = (p: string): p is Permission => (PERMISSIONS as readonly string[]).includes(p);

const toDef = (r: typeof roles.$inferSelect): RoleDef => ({
  key: r.key,
  name: r.name,
  permissions: r.permissions.filter(isPermission),
  recordScope: r.recordScope,
  isSystem: r.isSystem,
});

const builtinDef = (key: string): RoleDef | undefined => {
  const d = DEFAULT_ROLES[key];
  return d && { key, name: d.name, permissions: [...d.permissions], recordScope: d.scope, isSystem: true };
};

export async function listRoleDefs(workspaceId: string): Promise<RoleDef[]> {
  const hit = cache.get(workspaceId);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.roles;
  const rows = await db.select().from(roles).where(eq(roles.workspaceId, workspaceId)).orderBy(asc(roles.createdAt), asc(roles.key));
  const defs = rows.map(toDef);
  // A workspace not yet upgraded still gets the built-ins (`pnpm db:upgrade` writes them as rows).
  for (const key of Object.keys(DEFAULT_ROLES)) if (!defs.some((d) => d.key === key)) defs.push(builtinDef(key)!);
  cache.set(workspaceId, { at: Date.now(), roles: defs });
  return defs;
}

/** The role's current definition; an unknown key resolves to no permissions and own scope. */
export async function getRoleDef(workspaceId: string, key: string): Promise<RoleDef> {
  const def = (await listRoleDefs(workspaceId)).find((r) => r.key === key);
  return def ?? { key, name: key, permissions: [], recordScope: "own", isSystem: false };
}

/** Permissions and scope to put on an Actor. Cheap: served from the cache. */
export async function resolveAccess(workspaceId: string, roleKey: string): Promise<{ permissions: Permission[]; scope: RecordScope }> {
  const def = await getRoleDef(workspaceId, roleKey);
  return { permissions: def.permissions, scope: def.recordScope };
}

export async function assertRoleExists(workspaceId: string, key: string) {
  if (!(await listRoleDefs(workspaceId)).some((r) => r.key === key)) throw new AppError("validation_failed", `Unknown role '${key}'`, { fields: { role: "unknown role" } });
}

/** Insert the missing built-in roles. Never overwrites a workspace's edits. Idempotent. */
export async function seedDefaultRoles(tx: DbOrTx, workspaceId: string) {
  await tx
    .insert(roles)
    .values(Object.entries(DEFAULT_ROLES).map(([key, d]) => ({ workspaceId, key, name: d.name, permissions: [...d.permissions], recordScope: d.scope, isSystem: true })))
    .onConflictDoNothing();
}

/** Active users of the workspace whose role currently grants `permission` (e.g. notify everyone with audit.read). */
export async function usersWithPermission(workspaceId: string, permission: Permission): Promise<{ id: string; name: string; email: string; role: string }[]> {
  const keys = (await listRoleDefs(workspaceId)).filter((r) => r.permissions.includes(permission)).map((r) => r.key);
  if (!keys.length) return [];
  return db
    .select({ id: users.id, name: users.name, email: users.email, role: users.role })
    .from(users)
    .where(and(eq(users.workspaceId, workspaceId), eq(users.active, true), inArray(users.role, keys)));
}

// ---------- admin CRUD ----------

const keySchema = z
  .string()
  .min(1)
  .max(48)
  .regex(/^[a-z][a-z0-9_]*$/, "Use lowercase letters, digits and underscores, starting with a letter");

export const roleInputSchema = z.object({
  key: keySchema,
  name: z.string().trim().min(1).max(80),
  permissions: z.array(z.enum(PERMISSIONS)).max(PERMISSIONS.length).default([]),
  recordScope: z.enum(RECORD_SCOPES).default("own"),
});
export const rolePatchSchema = patchSchema(roleInputSchema.omit({ key: true }));

/** Any signed-in user may read roles (pickers); changes need users.manage. */
export const listRoles = (actor: Actor) => listRoleDefs(actor.workspaceId);

export async function getRole(actor: Actor, key: string): Promise<RoleDef> {
  const def = (await listRoleDefs(actor.workspaceId)).find((r) => r.key === key);
  if (!def) throw notFound("Role");
  return def;
}

export async function createRole(actor: Actor, input: z.input<typeof roleInputSchema>): Promise<RoleDef> {
  assertCan(actor, "users.manage");
  const parsed = roleInputSchema.parse(input);
  if ((await listRoleDefs(actor.workspaceId)).some((r) => r.key === parsed.key)) throw new AppError("conflict", `A role with key '${parsed.key}' already exists`);
  const [row] = await db
    .insert(roles)
    .values({ workspaceId: actor.workspaceId, key: parsed.key, name: parsed.name, permissions: [...new Set(parsed.permissions)], recordScope: parsed.recordScope })
    .onConflictDoNothing()
    .returning();
  invalidateRoles(actor.workspaceId);
  if (!row) throw new AppError("conflict", `A role with key '${parsed.key}' already exists`);
  return toDef(row);
}

export async function updateRole(actor: Actor, key: string, input: z.input<typeof rolePatchSchema>): Promise<RoleDef> {
  assertCan(actor, "users.manage");
  const current = await getRole(actor, key);
  const patch = rolePatchSchema.parse(input);
  // Admin must keep every permission, or the workspace could lock itself out of its own settings.
  if (key === "admin" && (patch.permissions !== undefined || patch.recordScope !== undefined)) {
    throw new AppError("validation_failed", "The admin role always has every permission and sees all records");
  }
  const next = {
    name: patch.name ?? current.name,
    permissions: patch.permissions ? [...new Set(patch.permissions)] : current.permissions,
    recordScope: patch.recordScope ?? current.recordScope,
  };
  // Upsert: a built-in served from defaults may not have a row yet in a workspace that was never upgraded.
  const [row] = await db
    .insert(roles)
    .values({ workspaceId: actor.workspaceId, key, ...next, isSystem: current.isSystem })
    .onConflictDoUpdate({ target: [roles.workspaceId, roles.key], set: { ...next, updatedAt: new Date() } })
    .returning();
  invalidateRoles(actor.workspaceId);
  return toDef(row);
}

export async function deleteRole(actor: Actor, key: string) {
  assertCan(actor, "users.manage");
  const current = await getRole(actor, key);
  if (current.isSystem) throw new AppError("validation_failed", "Built-in roles cannot be deleted");
  const [{ n }] = await db.execute<{ n: number }>(sql`
    select (select count(*) from ${users} where workspace_id = ${actor.workspaceId} and role = ${key})
         + (select count(*) from ${apiKeys} where workspace_id = ${actor.workspaceId} and role = ${key} and revoked_at is null) as n`);
  if (Number(n) > 0) throw new AppError("conflict", "This role is still assigned to users or API keys");
  await db.delete(roles).where(and(eq(roles.workspaceId, actor.workspaceId), eq(roles.key, key)));
  invalidateRoles(actor.workspaceId);
}
