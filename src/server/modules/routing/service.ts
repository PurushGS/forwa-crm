import { and, asc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { Actor } from "../../auth/actor";
import { assertCan } from "../../auth/policy";
import { db, type Tx } from "../../db/client";
import { ROUTING_SOURCES, routingRules, teams, users, type RoutingSource } from "../../db/schema";
import { AppError } from "../../lib/errors";
import { getObject } from "../metadata/service";

export const routingRuleInputSchema = z.object({
  enabled: z.boolean().default(false),
  teamId: z.uuid().nullable().default(null),
  fallbackOwnerId: z.uuid().nullable().default(null),
  applyToSources: z.array(z.enum(ROUTING_SOURCES)).default([...ROUTING_SOURCES]),
  onlyAvailable: z.boolean().default(true),
});
export type RoutingRuleInput = z.input<typeof routingRuleInputSchema>;

export type RoutingRule = {
  objectKey: string;
  enabled: boolean;
  teamId: string | null;
  fallbackOwnerId: string | null;
  applyToSources: RoutingSource[];
  onlyAvailable: boolean;
  updatedAt: string | null;
};

type RuleRow = typeof routingRules.$inferSelect;

const serialize = (objectKey: string, r: RuleRow | undefined): RoutingRule => ({
  objectKey,
  enabled: r?.enabled ?? false,
  teamId: r?.teamId ?? null,
  fallbackOwnerId: r?.fallbackOwnerId ?? null,
  applyToSources: r?.applyToSources ?? [...ROUTING_SOURCES],
  onlyAvailable: r?.onlyAvailable ?? true,
  updatedAt: r?.updatedAt.toISOString() ?? null,
});

/** An object without a stored rule reads as the disabled default. */
export async function getRoutingRule(actor: Actor, objectKey: string): Promise<RoutingRule> {
  assertCan(actor, "schema.manage");
  const obj = await getObject(actor.workspaceId, objectKey);
  const [row] = await db.select().from(routingRules).where(eq(routingRules.objectId, obj.id));
  return serialize(obj.key, row);
}

export async function putRoutingRule(actor: Actor, objectKey: string, input: RoutingRuleInput): Promise<RoutingRule> {
  assertCan(actor, "schema.manage");
  const obj = await getObject(actor.workspaceId, objectKey);
  const p = routingRuleInputSchema.parse(input);
  if (p.enabled && !p.teamId && !p.fallbackOwnerId) throw new AppError("validation_failed", "An enabled rule needs a team or a fallback owner");
  if (p.teamId) {
    const [t] = await db.select({ id: teams.id }).from(teams).where(and(eq(teams.id, p.teamId), eq(teams.workspaceId, actor.workspaceId)));
    if (!t) throw new AppError("validation_failed", "teamId does not match a team in this workspace", { fields: { teamId: "unknown team" } });
  }
  if (p.fallbackOwnerId) {
    const [u] = await db.select({ id: users.id }).from(users).where(and(eq(users.id, p.fallbackOwnerId), eq(users.workspaceId, actor.workspaceId)));
    if (!u) throw new AppError("validation_failed", "fallbackOwnerId does not match a user in this workspace", { fields: { fallbackOwnerId: "unknown user" } });
  }
  const values = { ...p, applyToSources: [...new Set(p.applyToSources)], updatedAt: new Date() };
  const [row] = await db
    .insert(routingRules)
    .values({ objectId: obj.id, workspaceId: actor.workspaceId, ...values })
    .onConflictDoUpdate({ target: routingRules.objectId, set: values })
    .returning();
  return serialize(obj.key, row);
}

export const availabilitySchema = z.object({ available: z.boolean() });

/** Check-in / check-out for auto-assignment. Only the signed-in user changes their own flag. */
export async function setAvailability(actor: Actor, available: boolean): Promise<{ available: boolean; availableChangedAt: string | null }> {
  if (!actor.userId) throw new AppError("bad_request", "Availability belongs to a user; API keys have none");
  const [row] = await db
    .update(users)
    .set({ available, availableChangedAt: sql`case when ${users.available} = ${available} then ${users.availableChangedAt} else now() end` })
    .where(and(eq(users.id, actor.userId), eq(users.workspaceId, actor.workspaceId)))
    .returning({ available: users.available, at: users.availableChangedAt });
  return { available: row.available, availableChangedAt: row.at?.toISOString() ?? null };
}

/** Write sources as rules name them. Seed and system writes never route. */
export function routingSource(source: string): RoutingSource | null {
  if (source === "session" || source === "ui") return "ui";
  if (source.startsWith("import")) return "import";
  return (ROUTING_SOURCES as readonly string[]).includes(source) ? (source as RoutingSource) : null;
}

export type Assignment = { ownerIds: string[]; teamId: string | null; fallback: boolean };

/**
 * Owners for `count` new records under the object's rule, or null when no rule applies.
 *
 * Correct across app instances: the team's assignment_state row is upserted with ON CONFLICT DO
 * UPDATE, which row-locks it until the caller's transaction commits, so concurrent writers queue on
 * it and each one sees the cursor its predecessor left. A whole batch is assigned in memory under
 * that one lock and the cursor written once.
 */
export async function assignOwners(tx: Tx, objectId: string, source: RoutingSource, count: number): Promise<Assignment | null> {
  const [rule] = await tx.select().from(routingRules).where(eq(routingRules.objectId, objectId));
  if (!rule?.enabled || !rule.applyToSources.includes(source)) return null;
  const fallback = (): Assignment | null => (rule.fallbackOwnerId ? { ownerIds: Array(count).fill(rule.fallbackOwnerId), teamId: rule.teamId, fallback: true } : null);
  if (!rule.teamId) return fallback();

  const [state] = await tx.execute<{ last_user_id: string | null }>(sql`
    insert into assignment_state (team_id) values (${rule.teamId})
    on conflict (team_id) do update set team_id = excluded.team_id
    returning last_user_id`);
  const members = await tx
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.teamId, rule.teamId), eq(users.active, true), rule.onlyAvailable ? eq(users.available, true) : undefined))
    .orderBy(asc(users.id));
  if (!members.length) return fallback();

  // uuid ordering in Postgres is bytewise, which matches lowercase hex string ordering here.
  const last = state.last_user_id;
  const after = last ? members.findIndex((m) => m.id > last) : 0;
  const start = after < 0 ? 0 : after;
  const ownerIds = Array.from({ length: count }, (_, i) => members[(start + i) % members.length].id);
  await tx.execute(sql`update assignment_state set last_user_id = ${ownerIds[count - 1]}, updated_at = now() where team_id = ${rule.teamId}`);
  return { ownerIds, teamId: rule.teamId, fallback: false };
}
