// Mirrors docs/CONTRACT.md. The UI depends only on these shapes, never on server modules.

export type Role = "admin" | "manager" | "agent" | "marketing";

export type FieldType =
  | "text"
  | "textarea"
  | "email"
  | "phone"
  | "url"
  | "number"
  | "currency"
  | "boolean"
  | "date"
  | "datetime"
  | "select"
  | "multiselect"
  | "stage"
  | "user"
  | "relation";

export const FIELD_TYPES: FieldType[] = [
  "text",
  "textarea",
  "email",
  "phone",
  "url",
  "number",
  "currency",
  "boolean",
  "date",
  "datetime",
  "select",
  "multiselect",
  "stage",
  "user",
  "relation",
];

export type FieldOption = { value: string; label: string; color?: string; category?: "open" | "won" | "lost" };

export type FieldDef = {
  id: string;
  key: string;
  label: string;
  type: FieldType;
  config: { options?: FieldOption[]; targetObject?: string; currency?: string };
  required: boolean;
  isUnique: boolean;
  isSystem: boolean;
  showInTable: boolean;
  /** Server-maintained (first_touch_at...): never editable in the UI. */
  readOnly?: boolean;
  position: number;
};

export type ObjectDef = {
  id: string;
  key: string;
  label: string;
  pluralLabel: string;
  icon: string;
  color: string;
  primaryField: string;
  isSystem: boolean;
  fields: FieldDef[];
};

export type User = { id: string; name: string; email: string; role: Role; active?: boolean; teamId?: string | null; available?: boolean };
export type Team = { id: string; name: string; leadUserId: string | null; memberIds: string[]; createdAt: string };
export type Notification = { id: string; type: string; title: string; body: string | null; recordId: string | null; objectKey: string | null; readAt: string | null; createdAt: string };

export type Me = {
  user: User;
  workspace: { id: string; name: string };
  permissions: string[];
};

export type CrmRecord = {
  id: string;
  objectKey: string;
  data: Record<string, unknown>;
  ownerId: string | null;
  owner: { id: string; name: string } | null;
  createdAt: string;
  updatedAt: string;
  source: string;
};

export type FilterOp =
  | "eq"
  | "neq"
  | "contains"
  | "not_contains"
  | "in"
  | "nin"
  | "gt"
  | "gte"
  | "lt"
  | "lte"
  | "is_empty"
  | "not_empty";

export type RoutingSource = "ui" | "api_key" | "webhook" | "import" | "mcp";
export const ROUTING_SOURCES: RoutingSource[] = ["ui", "api_key", "webhook", "import", "mcp"];
export type RoutingRule = {
  objectKey: string;
  enabled: boolean;
  teamId: string | null;
  fallbackOwnerId: string | null;
  applyToSources: RoutingSource[];
  onlyAvailable: boolean;
  updatedAt: string | null;
};

export type ViewFilter = { field: string; op: FilterOp; value?: unknown };
export type ViewSort = { field: string; dir: "asc" | "desc" };


export type ActivityType =
  | "created"
  | "updated"
  | "stage_changed"
  | "owner_changed"
  | "assigned"
  | "note"
  | "call"
  | "email"
  | "whatsapp"
  | "meeting"
  | "task"
  | "webhook"
  | "imported"
  | "deleted";

export type Activity = {
  id: string;
  type: ActivityType;
  actorLabel: string | null;
  body: string | null;
  payload: Record<string, unknown>;
  createdAt: string;
};




export type ImportJob = {
  id: string;
  objectId: string;
  objectKey?: string;
  source: string;
  fileName: string | null;
  status: "running" | "completed" | "failed";
  mode: "upsert" | "create";
  total: number;
  created: number;
  updated: number;
  failed: number;
  errors: { row: number; error: string }[];
  createdAt: string;
  finishedAt: string | null;
};

export type ApiKey = {
  id: string;
  name: string;
  prefix: string;
  role: Role;
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
  key?: string;
};

export type InboundWebhook = {
  id: string;
  name: string;
  token: string;
  url: string;
  objectKey?: string;
  objectId?: string;
  mapping: Record<string, string>;
  defaults: Record<string, unknown>;
  enabled: boolean;
  createdAt: string;
};


export type OutboundWebhook = {
  id: string;
  name: string;
  url: string;
  secret?: string;
  events: string[];
  objectKeys: string[];
  enabled: boolean;
  createdAt: string;
};


export const EVENT_TYPES = [
  "record.created",
  "record.updated",
  "record.deleted",
  "record.stage_changed",
  "activity.created",
  "task.created",
  "task.completed",
] as const;

/** `totalIsEstimate`: the server stopped counting at 10,000 and `total` is the planner estimate. */
export type ListMeta = { page: number; pageSize: number; total: number; totalIsEstimate?: boolean };
