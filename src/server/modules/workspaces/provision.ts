import { eq } from "drizzle-orm";
import { systemActor } from "../../auth/actor";
import { db } from "../../db/client";
import { users, workspaces, type Role } from "../../db/schema";
import { hashPassword } from "../../lib/crypto";
import { createObject, invalidateMetadata, type ObjectInput } from "../metadata/service";
import { B2C_TEMPLATE } from "../metadata/templates";
import { ensureDefaultSchema } from "../setup/default-schema";

export type ProvisionInput = {
  name: string;
  slug: string;
  users: { name: string; email: string; role: Role; password: string }[];
  template?: ObjectInput[];
};

/** Create a workspace with users and its starting schema. Replaces any workspace with the same slug. */
export async function provisionWorkspace(input: ProvisionInput) {
  const [old] = await db.select({ id: workspaces.id }).from(workspaces).where(eq(workspaces.slug, input.slug));
  if (old) {
    await db.delete(workspaces).where(eq(workspaces.id, old.id));
    invalidateMetadata(old.id);
  }
  const [ws] = await db.insert(workspaces).values({ name: input.name, slug: input.slug }).returning();
  const created = await db
    .insert(users)
    .values(await Promise.all(input.users.map(async (u) => ({ workspaceId: ws.id, name: u.name, email: u.email.toLowerCase(), role: u.role, passwordHash: await hashPassword(u.password) }))))
    .returning();
  const actor = systemActor(ws.id, "Setup");
  for (const obj of input.template ?? B2C_TEMPLATE) await createObject(actor, obj, { isSystem: true });
  await ensureDefaultSchema(ws.id);
  return { workspace: ws, users: created };
}
