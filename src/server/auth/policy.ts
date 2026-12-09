import type { Role } from "../db/schema";
import { forbidden } from "../lib/errors";
import type { Actor } from "./actor";

export type Permission =
  | "records.read_all"
  | "records.write"
  | "records.delete"
  | "records.import"
  | "records.export"
  | "records.reassign"
  | "schema.manage"
  | "users.manage"
  | "integrations.manage"
  | "views.manage_shared";

const MATRIX: Record<Role, Permission[]> = {
  admin: [
    "records.read_all",
    "records.write",
    "records.delete",
    "records.import",
    "records.export",
    "records.reassign",
    "schema.manage",
    "users.manage",
    "integrations.manage",
    "views.manage_shared",
  ],
  manager: ["records.read_all", "records.write", "records.delete", "records.import", "records.export", "records.reassign", "views.manage_shared"],
  marketing: ["records.read_all", "records.write", "records.import", "records.export", "views.manage_shared"],
  // Agents see and work only the records they own.
  agent: ["records.write"],
};

export const can = (actor: Pick<Actor, "role">, permission: Permission) => MATRIX[actor.role].includes(permission);

export function assertCan(actor: Actor, permission: Permission) {
  if (!can(actor, permission)) throw forbidden();
}

export const permissionsFor = (role: Role) => MATRIX[role];
