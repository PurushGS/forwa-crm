import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { Actor } from "../auth/actor";
import { AppError } from "../lib/errors";
import { resolveTimeZone } from "../lib/tz";
import { activityInputSchema, addActivity, listActivities, MANUAL_ACTIVITY_TYPES } from "../modules/activities/service";
import { getObject, listObjects } from "../modules/metadata/service";
import { BULK_MAX, bulkWrite } from "../modules/records/bulk";
import { FILTER_OPS } from "../modules/records/filters";
import { createRecord, deleteRecord, getRecord, listRecords, updateRecord, upsertRecord } from "../modules/records/service";
import { searchRecords } from "../modules/search/service";
import { createTask, listTasks } from "../modules/tasks/service";

type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean };

/** Every tool returns JSON text; domain errors become tool errors the model can read and recover from. */
async function run(fn: () => Promise<unknown>): Promise<ToolResult> {
  try {
    const out = await fn();
    return { content: [{ type: "text", text: JSON.stringify(out ?? { ok: true }, null, 2) }] };
  } catch (e) {
    const message = e instanceof AppError ? `${e.code}: ${e.message}` : e instanceof z.ZodError ? `validation_failed: ${e.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}` : "internal error";
    if (!(e instanceof AppError) && !(e instanceof z.ZodError)) console.error("[mcp] tool error", e);
    return { content: [{ type: "text", text: message }], isError: true };
  }
}

const object = z.string().describe("Object key, e.g. 'lead'. Use list_objects to discover.");
const id = z.string().describe("Record id (uuid)");
const data = z.record(z.string(), z.unknown()).describe("Field values keyed by field key (see describe_object)");
const filters = z
  .array(z.object({ field: z.string(), op: z.enum(FILTER_OPS), value: z.unknown().optional() }))
  .optional()
  .describe("Filters ANDed together. field = a field key or ownerId/createdAt/updatedAt. due_today / overdue take no value and work on date/datetime fields (e.g. next_follow_up_at)");

/** A fresh server per request: stateless, so it scales horizontally with no session affinity. */
export function createMcpServer(actor: Actor): McpServer {
  const server = new McpServer(
    { name: "forwa-crm", version: "1.0.0" },
    { instructions: "Forwa CRM. Start with list_objects/describe_object to learn the schema, then search/list/get/create/update records. Upsert matches on unique fields (e.g. email, phone)." },
  );
  const tool = server.registerTool.bind(server);

  tool("list_objects", { description: "List record types (objects) with their field keys", inputSchema: {} }, () =>
    run(async () => (await listObjects(actor.workspaceId)).map((o) => ({ key: o.key, label: o.label, primaryField: o.primaryField, fields: o.fields.map((f) => f.key) }))),
  );
  tool("describe_object", { description: "Full field definitions (types, options, required, unique) for an object", inputSchema: { object } }, (a) => run(() => getObject(actor.workspaceId, a.object)));
  tool("search_records", { description: "Quick search across all objects by name/email/phone", inputSchema: { query: z.string() } }, (a) => run(() => searchRecords(actor, a.query)));
  tool(
    "list_records",
    {
      description: "List records with filters, sort and pagination",
      inputSchema: {
        object,
        q: z.string().optional(),
        filters,
        sort: z.string().optional().describe("field:asc|desc"),
        page: z.number().int().optional(),
        pageSize: z.number().int().max(200).optional(),
        tz: z.string().optional().describe("IANA time zone for due_today/overdue; default Asia/Kolkata"),
      },
    },
    (a) =>
      run(async () => {
        const [field, dir] = (a.sort ?? "").split(":");
        return listRecords(actor, a.object, { q: a.q, filters: a.filters, sort: field ? { field, dir: dir === "asc" ? "asc" : "desc" } : null, page: a.page, pageSize: a.pageSize ?? 25, tz: resolveTimeZone(a.tz) });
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
  tool(
    "add_note",
    {
      description:
        "Log a note, call, email, whatsapp or meeting on a record's timeline. For a call, payload.disposition (a last_disposition option value, e.g. rnr, call_back_requested) updates the lead; call_back_requested needs payload.nextFollowUpAt. WhatsApp on a DND lead is refused unless a manager sends override: true.",
      inputSchema: {
        object,
        id,
        type: z.enum(MANUAL_ACTIVITY_TYPES).optional(),
        body: z.string(),
        payload: z.record(z.string(), z.unknown()).optional().describe("call: {disposition, subDisposition?, durationSec?, notes?, nextFollowUpAt?}"),
        override: z.boolean().optional(),
      },
    },
    (a) => run(() => addActivity(actor, a.object, a.id, activityInputSchema.parse({ type: a.type ?? "note", body: a.body, payload: a.payload, override: a.override }))),
  );
  tool("list_activities", { description: "Timeline and audit trail for a record", inputSchema: { object, id } }, (a) => run(() => listActivities(actor, a.object, a.id, 100)));
  tool("create_task", { description: "Create a follow-up task", inputSchema: { title: z.string(), dueAt: z.string().optional(), assigneeId: z.string().optional(), recordId: z.string().optional() } }, (a) => run(() => createTask(actor, a)));
  tool("list_tasks", { description: "List tasks", inputSchema: { status: z.enum(["open", "done"]).optional(), recordId: z.string().optional() } }, (a) => run(() => listTasks(actor, { status: a.status ?? null, recordId: a.recordId ?? null })));

  return server;
}
