import { and, asc, eq, inArray, notInArray } from "drizzle-orm";
import { z } from "zod";
import type { Actor } from "../../auth/actor";
import { assertCan } from "../../auth/policy";
import { db, type DbOrTx } from "../../db/client";
import { teams, users } from "../../db/schema";
import { AppError, notFound } from "../../lib/errors";
import { patchSchema } from "../../lib/zod";

export type Team = { id: string; name: string; leadUserId: string | null; memberIds: string[]; createdAt: string };

export const teamInputSchema = z.object({
  name: z.string().trim().min(1).max(80),
  leadUserId: z.uuid().nullable().default(null),
  /** Replaces the membership. A user belongs to at most one team, so this moves them. */
  memberIds: z.array(z.uuid()).max(1000).optional(),
});
export const teamPatchSchema = patchSchema(teamInputSchema);

async function loadAll(workspaceId: string, id?: string): Promise<Team[]> {
  const rows = await db.select().from(teams).where(and(eq(teams.workspaceId, workspaceId), id ? eq(teams.id, id) : undefined)).orderBy(asc(teams.name));
  if (!rows.length) return [];
  const members = await db
    .select({ id: users.id, teamId: users.teamId })
    .from(users)
    .where(and(eq(users.workspaceId, workspaceId), inArray(users.teamId, rows.map((r) => r.id))));
  return rows.map((t) => ({
    id: t.id,
    name: t.name,
    leadUserId: t.leadUserId,
    memberIds: members.filter((m) => m.teamId === t.id).map((m) => m.id),
    createdAt: t.createdAt.toISOString(),
  }));
}

/** Any signed-in user may read teams (pickers, filters); changes need users.manage. */
export const listTeams = (actor: Actor) => loadAll(actor.workspaceId);

export async function getTeam(actor: Actor, id: string): Promise<Team> {
  if (!z.uuid().safeParse(id).success) throw notFound("Team");
  const [team] = await loadAll(actor.workspaceId, id);
  if (!team) throw notFound("Team");
  return team;
}

async function assertUsers(tx: DbOrTx, workspaceId: string, ids: (string | null | undefined)[]) {
  const wanted = [...new Set(ids.filter((i): i is string => !!i))];
  if (!wanted.length) return;
  const found = await tx.select({ id: users.id }).from(users).where(and(eq(users.workspaceId, workspaceId), inArray(users.id, wanted)));
  if (found.length !== wanted.length) throw new AppError("validation_failed", "Unknown user id for this workspace");
}

async function setMembers(tx: DbOrTx, workspaceId: string, teamId: string, memberIds: string[]) {
  await tx
    .update(users)
    .set({ teamId: null })
    .where(and(eq(users.workspaceId, workspaceId), eq(users.teamId, teamId), memberIds.length ? notInArray(users.id, memberIds) : undefined));
  if (memberIds.length) await tx.update(users).set({ teamId }).where(and(eq(users.workspaceId, workspaceId), inArray(users.id, memberIds)));
}

const nameTaken = (e: unknown) => (e as { code?: string; cause?: { code?: string } }).code === "23505" || (e as { cause?: { code?: string } }).cause?.code === "23505";

export async function createTeam(actor: Actor, input: z.input<typeof teamInputSchema>): Promise<Team> {
  assertCan(actor, "users.manage");
  const parsed = teamInputSchema.parse(input);
  try {
    const id = await db.transaction(async (tx) => {
      await assertUsers(tx, actor.workspaceId, [parsed.leadUserId, ...(parsed.memberIds ?? [])]);
      const [row] = await tx.insert(teams).values({ workspaceId: actor.workspaceId, name: parsed.name, leadUserId: parsed.leadUserId }).returning({ id: teams.id });
      if (parsed.memberIds) await setMembers(tx, actor.workspaceId, row.id, parsed.memberIds);
      return row.id;
    });
    return getTeam(actor, id);
  } catch (e) {
    if (nameTaken(e)) throw new AppError("conflict", `A team named '${parsed.name}' already exists`);
    throw e;
  }
}

export async function updateTeam(actor: Actor, id: string, input: z.input<typeof teamPatchSchema>): Promise<Team> {
  assertCan(actor, "users.manage");
  await getTeam(actor, id);
  const parsed = teamPatchSchema.parse(input);
  try {
    await db.transaction(async (tx) => {
      await assertUsers(tx, actor.workspaceId, [parsed.leadUserId, ...(parsed.memberIds ?? [])]);
      if (parsed.name !== undefined || parsed.leadUserId !== undefined) await tx.update(teams).set({ name: parsed.name, leadUserId: parsed.leadUserId }).where(eq(teams.id, id));
      if (parsed.memberIds) await setMembers(tx, actor.workspaceId, id, parsed.memberIds);
    });
  } catch (e) {
    if (nameTaken(e)) throw new AppError("conflict", `A team named '${parsed.name}' already exists`);
    throw e;
  }
  return getTeam(actor, id);
}

/** Members are kept and simply become team-less (users.team_id is ON DELETE SET NULL). */
export async function deleteTeam(actor: Actor, id: string) {
  assertCan(actor, "users.manage");
  await getTeam(actor, id);
  await db.delete(teams).where(eq(teams.id, id));
}
