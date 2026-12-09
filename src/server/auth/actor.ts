import type { ApiKeyKind, Role } from "../db/schema";

/** Who is performing an operation. Every service call takes one; transports (UI, REST, MCP, webhook) build it. */
export type Actor = {
  workspaceId: string;
  userId: string | null;
  role: Role;
  label: string;
  via: "session" | "api_key" | "webhook" | "system";
  /** Present when acting through an API key; stamped on the audit trail. */
  apiKeyId?: string;
  /** API key kind ("ai_agent" keys are labelled "AI · <name>" and write-budgeted). Absent for sessions, webhooks and system. */
  kind?: ApiKeyKind;
};

/** Timeline label for an API key actor. */
export const apiKeyActorLabel = (kind: ApiKeyKind, name: string) => (kind === "ai_agent" ? `AI · ${name}` : `API key: ${name}`);

export const systemActor = (workspaceId: string, label = "System"): Actor => ({
  workspaceId,
  userId: null,
  role: "admin",
  label,
  via: "system",
});
