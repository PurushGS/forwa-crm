import type { RecordScope, Role } from "../db/schema";
import type { Permission } from "./policy";

/** Who is performing an operation. Every service call takes one; transports (UI, REST, MCP, webhook) build it. */
export type Actor = {
  workspaceId: string;
  userId: string | null;
  /** Role key in the workspace's `roles` table. */
  role: Role;
  label: string;
  via: "session" | "api_key" | "webhook" | "system";
  /** Present when acting through an API key; stamped on the audit trail. */
  apiKeyId?: string;
  /** Resolved from the role row when the transport builds the actor; absent means the built-in defaults. */
  permissions?: readonly Permission[];
  /** Which records the actor sees: own / team / all. Absent means the role's current scope (looked up). */
  scope?: RecordScope;
  /** The acting user's team; undefined means "not resolved yet" (looked up when needed). */
  teamId?: string | null;
};

export const systemActor = (workspaceId: string, label = "System"): Actor => ({
  workspaceId,
  userId: null,
  role: "admin",
  label,
  via: "system",
});
