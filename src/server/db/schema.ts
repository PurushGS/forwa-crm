import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const id = () => uuid("id").primaryKey().defaultRandom();
/** Time-ordered ids for high-volume append tables (see migration 0001). */
const id7 = () => uuid("id").primaryKey().default(sql`uuid_generate_v7()`);
const workspaceId = () => uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" });
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();

export const ROLES = ["admin", "manager", "agent", "marketing"] as const;
export type Role = (typeof ROLES)[number];

export const workspaces = pgTable("workspaces", {
  id: id(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  createdAt: createdAt(),
});

export const users = pgTable(
  "users",
  {
    id: id(),
    workspaceId: workspaceId(),
    email: text("email").notNull(),
    name: text("name").notNull(),
    role: text("role").$type<Role>().notNull().default("agent"),
    passwordHash: text("password_hash"),
    active: boolean("active").notNull().default(true),
    teamId: uuid("team_id").references((): AnyPgColumn => teams.id, { onDelete: "set null" }),
    /** Check-in/out for auto-assignment: unavailable users get no new records. */
    available: boolean("available").notNull().default(true),
    availableChangedAt: timestamp("available_changed_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("users_email_uq").on(t.email), index("users_team_idx").on(t.teamId)],
);

export const teams = pgTable(
  "teams",
  {
    id: id(),
    workspaceId: workspaceId(),
    name: text("name").notNull(),
    leadUserId: uuid("lead_user_id").references((): AnyPgColumn => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("teams_ws_name_uq").on(t.workspaceId, t.name)],
);

/** Round-robin cursor per team. Row-locked (`for update`) inside the record write transaction. */
export const assignmentState = pgTable("assignment_state", {
  teamId: uuid("team_id").primaryKey().references(() => teams.id, { onDelete: "cascade" }),
  lastUserId: uuid("last_user_id").references(() => users.id, { onDelete: "set null" }),
  updatedAt: updatedAt(),
});

/** In-app notifications (bell). Written by modules via notifications/service notify(). */
export const notifications = pgTable(
  "notifications",
  {
    id: id7(),
    workspaceId: workspaceId(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    title: text("title").notNull(),
    body: text("body"),
    recordId: uuid("record_id").references(() => records.id, { onDelete: "cascade" }),
    readAt: timestamp("read_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index("notifications_user_idx").on(t.userId, t.createdAt.desc().nullsFirst()),
    index("notifications_unread_idx").on(t.userId, t.createdAt.desc().nullsFirst()).where(sql`read_at is null`),
  ],
);

/** An object is a record type (Lead, Opportunity, Payment...). Admins can create new ones at runtime. */
export const objects = pgTable(
  "objects",
  {
    id: id(),
    workspaceId: workspaceId(),
    key: text("key").notNull(),
    label: text("label").notNull(),
    pluralLabel: text("plural_label").notNull(),
    icon: text("icon").notNull().default("box"),
    color: text("color").notNull().default("slate"),
    primaryField: text("primary_field").notNull().default("name"),
    isSystem: boolean("is_system").notNull().default(false),
    position: integer("position").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("objects_ws_key_uq").on(t.workspaceId, t.key)],
);

export const FIELD_TYPES = [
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
] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

export type FieldOption = {
  value: string;
  label: string;
  color?: string;
  /** For stage fields: open | won | lost */
  category?: "open" | "won" | "lost";
};

export type FieldConfig = {
  options?: FieldOption[];
  /** For relation fields: key of the target object */
  targetObject?: string;
  currency?: string;
};

export const fields = pgTable(
  "fields",
  {
    id: id(),
    workspaceId: workspaceId(),
    objectId: uuid("object_id").notNull().references(() => objects.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    label: text("label").notNull(),
    type: text("type").$type<FieldType>().notNull(),
    config: jsonb("config").$type<FieldConfig>().notNull().default({}),
    required: boolean("required").notNull().default(false),
    /** Unique fields act as dedupe keys for imports, webhooks and upserts. */
    isUnique: boolean("is_unique").notNull().default(false),
    isSystem: boolean("is_system").notNull().default(false),
    showInTable: boolean("show_in_table").notNull().default(true),
    position: integer("position").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("fields_obj_key_uq").on(t.objectId, t.key)],
);

export const records = pgTable(
  "records",
  {
    id: id7(),
    workspaceId: workspaceId(),
    objectId: uuid("object_id").notNull().references(() => objects.id, { onDelete: "cascade" }),
    data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
    ownerId: uuid("owner_id").references(() => users.id, { onDelete: "set null" }),
    searchText: text("search_text").notNull().default(""),
    createdBy: uuid("created_by"),
    source: text("source").notNull().default("ui"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [
    // `.desc()` alone emits DESC NULLS LAST, which never matches the `order by created_at desc` (NULLS FIRST)
    // the code emits, so the planner can't use the index for sorting. Keep these in step with buildOrder.
    index("records_list_idx").on(t.workspaceId, t.objectId, t.createdAt.desc().nullsFirst(), t.id.desc().nullsFirst()).where(sql`deleted_at is null`),
    index("records_owner_created_idx").on(t.objectId, t.ownerId, t.createdAt.desc().nullsFirst()).where(sql`deleted_at is null`),
    // Seeded pipelines key the stage field as `stage`; stage `eq` filters compile to `data->>'stage' = $1`.
    index("records_stage_created_idx").on(t.objectId, sql`(${t.data}->>'stage')`, t.createdAt.desc().nullsFirst()).where(sql`deleted_at is null`),
    // 1–2 character searches: prefix range on the head of search_text (see searchCondition).
    index("records_search_prefix_idx").on(t.workspaceId, sql`left(${t.searchText}, 64) text_pattern_ops`).where(sql`deleted_at is null`),
    index("records_data_gin").using("gin", sql`${t.data} jsonb_path_ops`),
    index("records_search_trgm").using("gin", sql`${t.searchText} gin_trgm_ops`),
  ],
);

/** Normalized unique values per record; enforces dedupe at the database level. */
export const recordKeys = pgTable(
  "record_keys",
  {
    objectId: uuid("object_id").notNull().references(() => objects.id, { onDelete: "cascade" }),
    fieldKey: text("field_key").notNull(),
    value: text("value").notNull(),
    recordId: uuid("record_id").notNull().references(() => records.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.objectId, t.fieldKey, t.value] }), index("record_keys_record_idx").on(t.recordId)],
);

export const ACTIVITY_TYPES = [
  "created",
  "updated",
  "stage_changed",
  "owner_changed",
  "note",
  "call",
  "email",
  "whatsapp",
  "meeting",
  "task",
  "webhook",
  "imported",
  "deleted",
] as const;
export type ActivityType = (typeof ACTIVITY_TYPES)[number];

/** Timeline + audit trail. Every mutation on a record lands here. */
export const activities = pgTable(
  "activities",
  {
    id: id7(),
    workspaceId: workspaceId(),
    recordId: uuid("record_id").notNull().references(() => records.id, { onDelete: "cascade" }),
    type: text("type").$type<ActivityType>().notNull(),
    actorId: uuid("actor_id"),
    actorLabel: text("actor_label"),
    /** Set when the change came through an API key, so attribution survives key renames/deletes. */
    apiKeyId: uuid("api_key_id"),
    body: text("body"),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [index("activities_record_idx").on(t.recordId, t.createdAt.desc().nullsFirst())],
);

export const tasks = pgTable(
  "tasks",
  {
    id: id(),
    workspaceId: workspaceId(),
    recordId: uuid("record_id").references(() => records.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    notes: text("notes"),
    dueAt: timestamp("due_at", { withTimezone: true }),
    assigneeId: uuid("assignee_id").references(() => users.id, { onDelete: "set null" }),
    status: text("status").$type<"open" | "done">().notNull().default("open"),
    createdBy: uuid("created_by"),
    createdAt: createdAt(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (t) => [index("tasks_assignee_idx").on(t.workspaceId, t.assigneeId, t.status, t.dueAt)],
);

export type ViewFilter = { field: string; op: string; value?: unknown };
export type ViewSort = { field: string; dir: "asc" | "desc" };

/** Saved views ("smartboards"): filters + sort + columns + layout. */
export const views = pgTable("views", {
  id: id(),
  workspaceId: workspaceId(),
  objectId: uuid("object_id").notNull().references(() => objects.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  layout: text("layout").$type<"table" | "board">().notNull().default("table"),
  filters: jsonb("filters").$type<ViewFilter[]>().notNull().default([]),
  sort: jsonb("sort").$type<ViewSort | null>(),
  columns: jsonb("columns").$type<string[] | null>(),
  shared: boolean("shared").notNull().default(true),
  ownerId: uuid("owner_id"),
  createdAt: createdAt(),
});

export const API_KEY_KINDS = ["user", "ai_agent", "integration"] as const;
export type ApiKeyKind = (typeof API_KEY_KINDS)[number];

export const apiKeys = pgTable("api_keys", {
  id: id(),
  workspaceId: workspaceId(),
  name: text("name").notNull(),
  prefix: text("prefix").notNull(),
  hash: text("hash").notNull().unique(),
  role: text("role").$type<Role>().notNull().default("admin"),
  /** user | ai_agent | integration. ai_agent keys are labelled "AI · <name>" and have a write budget. */
  kind: text("kind").$type<ApiKeyKind>().notNull().default("user"),
  /** Optional team scope: the key sees what a member of this team would (enforced by team visibility). */
  teamId: uuid("team_id").references(() => teams.id, { onDelete: "set null" }),
  /** Max record writes per clock hour; null = unlimited. ai_agent keys default to 1,000. */
  writeBudgetPerHour: integer("write_budget_per_hour"),
  createdBy: uuid("created_by"),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  createdAt: createdAt(),
});

/** Record writes per API key per clock hour, for the write budget. Row-locked by the upsert, so it holds across instances. */
export const apiKeyUsage = pgTable(
  "api_key_usage",
  {
    apiKeyId: uuid("api_key_id").notNull().references(() => apiKeys.id, { onDelete: "cascade" }),
    windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
    writes: integer("writes").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.apiKeyId, t.windowStart] })],
);

export const EXPORT_STATUSES = ["started", "completed", "cancelled", "failed"] as const;
export type ExportStatus = (typeof EXPORT_STATUSES)[number];

/** Export audit: one row per export, written at start and updated when the stream ends. */
export const exportLogs = pgTable(
  "export_logs",
  {
    id: id7(),
    workspaceId: workspaceId(),
    actorId: uuid("actor_id"),
    apiKeyId: uuid("api_key_id"),
    actorLabel: text("actor_label").notNull(),
    via: text("via").notNull(),
    objectKey: text("object_key").notNull(),
    /** { q, filters, viewId, sort } as requested. */
    query: jsonb("query").$type<Record<string, unknown>>().notNull().default({}),
    format: text("format").notNull().default("csv"),
    rowCount: integer("row_count").notNull().default(0),
    bytes: integer("bytes").notNull().default(0),
    status: text("status").$type<ExportStatus>().notNull().default("started"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [index("export_logs_ws_idx").on(t.workspaceId, t.startedAt.desc().nullsFirst())],
);

/** Inbound webhook endpoints: any system can POST JSON and it becomes a record. */
export const inboundWebhooks = pgTable("inbound_webhooks", {
  id: id(),
  workspaceId: workspaceId(),
  name: text("name").notNull(),
  token: text("token").notNull().unique(),
  objectId: uuid("object_id").notNull().references(() => objects.id, { onDelete: "cascade" }),
  /** Map of CRM field key -> dotted path in incoming payload. Empty = use payload keys as-is. */
  mapping: jsonb("mapping").$type<Record<string, string>>().notNull().default({}),
  defaults: jsonb("defaults").$type<Record<string, unknown>>().notNull().default({}),
  enabled: boolean("enabled").notNull().default(true),
  createdAt: createdAt(),
});

export const inboundEvents = pgTable(
  "inbound_events",
  {
    id: id7(),
    webhookId: uuid("webhook_id").notNull().references(() => inboundWebhooks.id, { onDelete: "cascade" }),
    status: text("status").$type<"processed" | "failed">().notNull(),
    payload: jsonb("payload"),
    recordId: uuid("record_id"),
    error: text("error"),
    createdAt: createdAt(),
  },
  (t) => [index("inbound_events_wh_idx").on(t.webhookId, t.createdAt.desc().nullsFirst())],
);

export const EVENT_TYPES = [
  "record.created",
  "record.updated",
  "record.deleted",
  "record.stage_changed",
  "activity.created",
  "task.created",
  "task.completed",
] as const;
export type EventType = (typeof EVENT_TYPES)[number];

/** Outbound webhook subscriptions. */
export const webhookSubscriptions = pgTable("webhook_subscriptions", {
  id: id(),
  workspaceId: workspaceId(),
  name: text("name").notNull(),
  url: text("url").notNull(),
  secret: text("secret").notNull(),
  events: jsonb("events").$type<string[]>().notNull().default([]),
  objectKeys: jsonb("object_keys").$type<string[]>().notNull().default([]),
  enabled: boolean("enabled").notNull().default(true),
  createdAt: createdAt(),
});

/** Transactional outbox: written in the same transaction as the change, delivered by the worker. */
export const webhookDeliveries = pgTable(
  "webhook_deliveries",
  {
    id: id7(),
    subscriptionId: uuid("subscription_id").notNull().references(() => webhookSubscriptions.id, { onDelete: "cascade" }),
    event: text("event").notNull(),
    payload: jsonb("payload").notNull(),
    status: text("status").$type<"pending" | "delivered" | "failed">().notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
    responseStatus: integer("response_status"),
    lastError: text("last_error"),
    createdAt: createdAt(),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
  },
  (t) => [index("webhook_deliveries_due_idx").on(t.status, t.nextAttemptAt)],
);

export const importJobs = pgTable("import_jobs", {
  id: id(),
  workspaceId: workspaceId(),
  objectId: uuid("object_id").notNull().references(() => objects.id, { onDelete: "cascade" }),
  source: text("source").notNull(),
  fileName: text("file_name"),
  status: text("status").$type<"running" | "completed" | "failed">().notNull().default("running"),
  mode: text("mode").$type<"upsert" | "create">().notNull().default("upsert"),
  total: integer("total").notNull().default(0),
  created: integer("created").notNull().default(0),
  updated: integer("updated").notNull().default(0),
  failed: integer("failed").notNull().default(0),
  errors: jsonb("errors").$type<{ row: number; error: string }[]>().notNull().default([]),
  createdBy: uuid("created_by"),
  createdAt: createdAt(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
});

/** Idempotency-Key replay store for POST/PUT: retries return the first response instead of writing twice. */
export const idempotencyKeys = pgTable(
  "idempotency_keys",
  {
    workspaceId: workspaceId(),
    key: text("key").notNull(),
    fingerprint: text("fingerprint").notNull(),
    status: integer("status"),
    response: jsonb("response"),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.key] }), index("idempotency_created_idx").on(t.createdAt)],
);
