import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { Actor } from "../auth/actor";
import { permissionsFor } from "../auth/policy";
import { AppError } from "../lib/errors";
import { activityInputSchema, addActivity, listActivities, MANUAL_ACTIVITY_TYPES } from "../modules/activities/service";
import { getObject, listObjects } from "../modules/metadata/service";
import { BULK_MAX, bulkWrite } from "../modules/records/bulk";
import { FILTER_OPS } from "../modules/records/filters";
import { createRecord, deleteRecord, getRecord, listRecords, updateRecord, upsertRecord } from "../modules/records/service";
import { searchRecords } from "../modules/search/service";
import { createTask, listTasks } from "../modules/tasks/service";

type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean; _meta?: Record<string, unknown> };

/** Who the server is acting as: tells an AI client its own identity (and that its writes are labelled). */
export const performedBy = (actor: Actor) => ({ label: actor.label, kind: actor.kind ?? (actor.via === "session" ? "user" : actor.via), apiKeyId: actor.apiKeyId ?? null, userId: actor.userId, role: actor.role });

/**
 * Every tool returns JSON text; domain errors become tool errors the model can read and recover from.
 * A second text block (and `_meta.performedBy`) names the actor the call ran as.
 */
async function runAs(actor: Actor, fn: () => Promise<unknown>): Promise<ToolResult> {
  const by = performedBy(actor);
  const identity = { type: "text" as const, text: JSON.stringify({ performedBy: by }) };
  try {
    const out = await fn();
    return { content: [{ type: "text", text: JSON.stringify(out ?? { ok: true }, null, 2) }, identity], _meta: { performedBy: by } };
  } catch (e) {
    const message = e instanceof AppError ? `${e.code}: ${e.message}` : e instanceof z.ZodError ? `validation_failed: ${e.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}` : "internal error";
    if (!(e instanceof AppError) && !(e instanceof z.ZodError)) console.error("[mcp] tool error", e);
    return { content: [{ type: "text", text: message }, identity], isError: true, _meta: { performedBy: by } };
  }
}

const object = z.string().describe("Object key, e.g. 'lead'. Use list_objects to discover.");
const id = z.string().describe("Record id (uuid)");
const data = z.record(z.string(), z.unknown()).describe("Field values keyed by field key (see describe_object)");
const filters = z
  .array(z.object({ field: z.string(), op: z.enum(FILTER_OPS), value: z.unknown().optional() }))
  .optional()
  .describe("Filters ANDed together. field = a field key or ownerId/createdAt/updatedAt");

/** A fresh server per request: stateless, so it scales horizontally with no session affinity. */
export function createMcpServer(actor: Actor): McpServer {
  const server = new McpServer(
    { name: "forwa-crm", version: "1.0.0" },
    {
      instructions:
        "Forwa CRM. Start with list_objects/describe_object to learn the schema, then search/list/get/create/update records. Upsert matches on unique fields (e.g. email, phone). " +
        `You are acting as "${actor.label}"; every change you make is attributed to it on the record timeline, and each tool result names it in performedBy. Call whoami for your permissions.`,
    },
  );
  const tool = server.registerTool.bind(server);
  const run = (fn: () => Promise<unknown>) => runAs(actor, fn);

  tool("whoami", { description: "Who this connection acts as: label, key kind (ai_agent, integration, user), role and permissions", inputSchema: {} }, () =>
    run(async () => ({ ...performedBy(actor), permissions: permissionsFor(actor.role) })),
  );

  tool("list_objects", { description: "List record types (objects) with their field keys", inputSchema: {} }, () =>
    run(async () => (await listObjects(actor.workspaceId)).map((o) => ({ key: o.key, label: o.label, primaryField: o.primaryField, fields: o.fields.map((f) => f.key) }))),
  );
  tool("describe_object", { description: "Full field definitions (types, options, required, unique) for an object", inputSchema: { object } }, (a) => run(() => getObject(actor.workspaceId, a.object)));
  tool("search_records", { description: "Quick search across all objects by name/email/phone", inputSchema: { query: z.string() } }, (a) => run(() => searchRecords(actor, a.query)));
  tool(
    "list_records",
    {
      description: "List records with filters, sort and pagination",
      inputSchema: { object, q: z.string().optional(), filters, sort: z.string().optional().describe("field:asc|desc"), page: z.number().int().optional(), pageSize: z.number().int().max(200).optional() },
    },
    (a) =>
      run(async () => {
        const [field, dir] = (a.sort ?? "").split(":");
        return listRecords(actor, a.object, { q: a.q, filters: a.filters, sort: field ? { field, dir: dir === "asc" ? "asc" : "desc" } : null, page: a.page, pageSize: a.pageSize ?? 25 });
      }),
  );
  tool("get_record", { description: "Get one record", inputSchema: { object, id } }, (a) => run(() => getRecord(actor, a.object, a.id)));
  tool("create_record", { description: "Create a record", inputSchema: { object, data, ownerId: z.string().optional() } }, (a) => run(() => createRecord(actor, a.object, { data: a.data, ownerId: a.ownerId }, { source: "mcp" })));
  tool("update_record", { description: "Update fields on a record (merge; null clears a field)", inputSchema: { object, id, data, ownerId: z.string().nullable().optional() } }, (a) =>
    run(() => updateRecord(actor, a.object, a.id, { data: a.data, ownerId: a.ownerId }, { source: "mcp" })),
  );
  tool("upsert_record", { description: "Create or update by unique fields (email/phone...)", inputSchema: { object, data, ownerId: z.string().optional() } }, (a) =>
    run(() => upsertRecord(actor, a.object, { data: a.data, ownerId: a.ownerId }, { source: "mcp" })),
  );
  tool("delete_record", { description: "Delete a record", inputSchema: { object, id }, annotations: { destructiveHint: true } }, (a) => run(() => deleteRecord(actor, a.object, a.id)));
  tool(
    "bulk_upsert",
    { description: `Create/update up to ${BULK_MAX} records at once`, inputSchema: { object, records: z.array(z.object({ data, ownerId: z.string().optional() })).max(BULK_MAX), mode: z.enum(["upsert", "create"]).optional() } },
    (a) => run(() => bulkWrite(actor, a.object, a.records, { mode: a.mode ?? "upsert", source: "mcp", unknown: "reject" })),
  );
  tool("add_note", { description: "Log a note, call, email, whatsapp or meeting on a record's timeline", inputSchema: { object, id, type: z.enum(MANUAL_ACTIVITY_TYPES).optional(), body: z.string() } }, (a) =>
    run(() => addActivity(actor, a.object, a.id, activityInputSchema.parse({ type: a.type ?? "note", body: a.body }))),
  );
  tool("list_activities", { description: "Timeline and audit trail for a record", inputSchema: { object, id } }, (a) => run(() => listActivities(actor, a.object, a.id, 100)));
  tool("create_task", { description: "Create a follow-up task", inputSchema: { title: z.string(), dueAt: z.string().optional(), assigneeId: z.string().optional(), recordId: z.string().optional() } }, (a) => run(() => createTask(actor, a)));
  tool("list_tasks", { description: "List tasks", inputSchema: { status: z.enum(["open", "done"]).optional(), recordId: z.string().optional() } }, (a) => run(() => listTasks(actor, { status: a.status ?? null, recordId: a.recordId ?? null })));

  return server;
}
