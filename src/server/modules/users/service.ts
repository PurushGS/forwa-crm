import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import type { Actor } from "../../auth/actor";
import { assertCan } from "../../auth/policy";
import { db } from "../../db/client";
import { ROLES, users, workspaces } from "../../db/schema";
import { hashPassword, verifyPassword } from "../../lib/crypto";
import { AppError, notFound } from "../../lib/errors";

const publicUser = (u: typeof users.$inferSelect) => ({ id: u.id, name: u.name, email: u.email, role: u.role, active: u.active, teamId: u.teamId, available: u.available });
export type PublicUser = ReturnType<typeof publicUser>;

export async function listUsers(actor: Actor): Promise<PublicUser[]> {
  const rows = await db.select().from(users).where(eq(users.workspaceId, actor.workspaceId)).orderBy(asc(users.name));
  return rows.map(publicUser);
}

export const userInputSchema = z.object({
  name: z.string().min(1).max(120),
  email: z.email().transform((e) => e.toLowerCase()),
  role: z.enum(ROLES).default("agent"),
  password: z.string().min(8).max(200),
});

export async function createUser(actor: Actor, input: z.input<typeof userInputSchema>): Promise<PublicUser> {
  assertCan(actor, "users.manage");
  const parsed = userInputSchema.parse(input);
  const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.email, parsed.email));
  if (existing) throw new AppError("conflict", "A user with this email already exists");
  const [row] = await db
    .insert(users)
    .values({ workspaceId: actor.workspaceId, name: parsed.name, email: parsed.email, role: parsed.role, passwordHash: await hashPassword(parsed.password) })
    .returning();
  return publicUser(row);
}

export async function getUser(workspaceId: string, id: string) {
  const [row] = await db.select().from(users).where(and(eq(users.id, id), eq(users.workspaceId, workspaceId)));
  if (!row) throw notFound("User");
  return row;
}

/** Returns the user on valid credentials, null otherwise (no user enumeration). */
export async function authenticate(email: string, password: string) {
  const [row] = await db.select().from(users).where(eq(users.email, email.trim().toLowerCase()));
  if (!row?.passwordHash || !row.active) {
    await hashPassword(password); // equalize timing
    return null;
  }
  return (await verifyPassword(password, row.passwordHash)) ? row : null;
}

export async function loadSessionUser(userId: string) {
  const [row] = await db
    .select({ user: users, workspace: { id: workspaces.id, name: workspaces.name } })
    .from(users)
    .innerJoin(workspaces, eq(workspaces.id, users.workspaceId))
    .where(eq(users.id, userId));
  if (!row || !row.user.active) return null;
  return { user: publicUser(row.user), workspaceId: row.user.workspaceId, workspace: row.workspace };
}
