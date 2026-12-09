import type { RecordScope, Role } from "../db/schema";
import { forbidden } from "../lib/errors";
import type { Actor } from "./actor";

/** Every grantable permission. Which records an actor sees is the role's `recordScope`, not a permission. */
export const PERMISSIONS = [
  "records.write",
  "records.delete",
  "records.import",
  "records.export",
  "records.reassign",
  "schema.manage",
  "users.manage",
  "integrations.manage",
  "views.manage_shared",
  /** Read the audit log (F4 endpoints). Admin only by default. */
  "audit.read",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export type RoleDefaults = { name: string; permissions: Permission[]; scope: RecordScope };

/**
 * Built-in roles, seeded into every workspace (setup step `access.default_roles`) and used as the
 * fallback when a workspace has no row for a built-in key yet. Admins edit the workspace rows.
 * Export defaults to admin and manager only (research recommendation, F4).
 */
export const DEFAULT_ROLES: Record<string, RoleDefaults> = {
  admin: { name: "Admin", permissions: [...PERMISSIONS], scope: "all" },
  manager: {
    name: "Manager",
    permissions: ["records.write", "records.delete", "records.import", "records.export", "records.reassign", "views.manage_shared"],
    scope: "all",
  },
  // Agents see and work only the records they own.
  agent: { name: "Agent", permissions: ["records.write"], scope: "own" },
  marketing: { name: "Marketing", permissions: ["records.write", "records.import", "views.manage_shared"], scope: "all" },
  team_lead: { name: "Team lead", permissions: ["records.write", "records.reassign"], scope: "team" },
  ops: { name: "Ops", permissions: [], scope: "all" },
  finance: { name: "Finance", permissions: [], scope: "all" },
  leadership: { name: "Leadership", permissions: [], scope: "all" },
};

/**
 * Permissions resolved from the actor's role. Transports put the workspace's role row on the actor
 * (`permissions`, from the cached roles in modules/roles); actors built in code without them (system,
 * seed, tests) fall back to the built-in defaults for their role key.
 */
export const permissionsOf = (actor: Pick<Actor, "role" | "permissions">): readonly Permission[] => actor.permissions ?? DEFAULT_ROLES[actor.role]?.permissions ?? [];

export const can = (actor: Pick<Actor, "role" | "permissions">, permission: Permission) => permissionsOf(actor).includes(permission);

export function assertCan(actor: Actor, permission: Permission) {
  if (!can(actor, permission)) throw forbidden();
}

/** Built-in defaults for a role key (no workspace lookup). Prefer `permissionsOf(actor)`; kept for callers such as the MCP server. */
export const permissionsFor = (role: Role): Permission[] => DEFAULT_ROLES[role]?.permissions ?? [];
