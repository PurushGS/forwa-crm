import { FILTER_OPS } from "../modules/records/filters";
import type { FieldDef, ObjectDef } from "../modules/metadata/service";
import { adminPaths } from "./openapi-admin";

type Schema = Record<string, unknown>;

function fieldSchema(f: FieldDef): Schema {
  const base: Schema = { description: f.label };
  switch (f.type) {
    case "number":
    case "currency":
      return { ...base, type: "number" };
    case "boolean":
      return { ...base, type: "boolean" };
    case "date":
      return { ...base, type: "string", format: "date" };
    case "datetime":
      return { ...base, type: "string", format: "date-time" };
    case "email":
      return { ...base, type: "string", format: "email" };
    case "user":
    case "relation":
      return { ...base, type: "string", format: "uuid" };
    case "select":
    case "stage":
      return { ...base, type: "string", enum: (f.config.options ?? []).map((o) => o.value) };
    case "multiselect":
      return { ...base, type: "array", items: { type: "string", enum: (f.config.options ?? []).map((o) => o.value) } };
    default:
      return { ...base, type: "string" };
  }
}

const envelope = (data: Schema, meta = false): Schema => ({
  type: "object",
  properties: { data, ...(meta ? { meta: { type: "object", properties: { page: { type: "integer" }, pageSize: { type: "integer" }, total: { type: "integer" } } } } : {}) },
});
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const json = (schema: Schema, description = "OK") => ({ description, content: { "application/json": { schema } } });
const errors = { "4XX": json(ref("Error"), "Error") };

/** OpenAPI 3.1 generated from live metadata: every custom object/field shows up automatically. */
export function buildOpenApi(objects: ObjectDef[], baseUrl: string) {
  const schemas: Record<string, Schema> = {
    Error: { type: "object", properties: { error: { type: "object", properties: { code: { type: "string" }, message: { type: "string" }, details: {} }, required: ["code", "message"] } } },
    Filter: { type: "object", properties: { field: { type: "string" }, op: { type: "string", enum: [...FILTER_OPS] }, value: {} }, required: ["field", "op"] },
    BulkResult: { type: "object", properties: { created: { type: "integer" }, updated: { type: "integer" }, failed: { type: "integer" }, errors: { type: "array", items: { type: "object", properties: { index: { type: "integer" }, error: { type: "string" } } } } } },
  };
  const paths: Record<string, Schema> = {};

  for (const o of objects) {
    const name = o.key.replace(/(^|_)(\w)/g, (_, __, c: string) => c.toUpperCase());
    schemas[`${name}Data`] = {
      type: "object",
      properties: Object.fromEntries(o.fields.map((f) => [f.key, fieldSchema(f)])),
      required: o.fields.filter((f) => f.required).map((f) => f.key),
      additionalProperties: false,
    };
    schemas[name] = {
      type: "object",
      properties: {
        id: { type: "string", format: "uuid" },
        objectKey: { const: o.key },
        data: ref(`${name}Data`),
        ownerId: { type: ["string", "null"], format: "uuid" },
        createdAt: { type: "string", format: "date-time" },
        updatedAt: { type: "string", format: "date-time" },
      },
    };
    const input = { type: "object", properties: { data: ref(`${name}Data`), ownerId: { type: ["string", "null"], format: "uuid" } }, required: ["data"] };
    const body = { required: true, content: { "application/json": { schema: input } } };
    const base = `/api/v1/objects/${o.key}/records`;
    const tag = [o.pluralLabel];
    const idParam = [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }];

    paths[base] = {
      get: {
        tags: tag,
        summary: `List ${o.pluralLabel}`,
        parameters: [
          { name: "q", in: "query", schema: { type: "string" }, description: "Full-text-ish search" },
          { name: "filters", in: "query", schema: { type: "string" }, description: "JSON array of Filter" },
          { name: "sort", in: "query", schema: { type: "string" }, example: "createdAt:desc" },
          { name: "page", in: "query", schema: { type: "integer", default: 1 } },
          { name: "pageSize", in: "query", schema: { type: "integer", default: 50, maximum: 200 } },
          { name: "viewId", in: "query", schema: { type: "string", format: "uuid" } },
        ],
        responses: { 200: json(envelope({ type: "array", items: ref(name) }, true)), ...errors },
      },
      post: { tags: tag, summary: `Create ${o.label}`, requestBody: body, responses: { 201: json(envelope(ref(name)), "Created"), ...errors } },
      put: { tags: tag, summary: `Upsert ${o.label} by unique fields (${o.fields.filter((f) => f.isUnique).map((f) => f.key).join(", ") || "none"})`, requestBody: body, responses: { 200: json(envelope(ref(name))), 201: json(envelope(ref(name)), "Created"), ...errors } },
    };
    paths[`${base}/bulk`] = {
      post: {
        tags: tag,
        summary: `Bulk create/upsert up to 1000 ${o.pluralLabel}`,
        requestBody: { required: true, content: { "application/json": { schema: { type: "object", properties: { records: { type: "array", items: input, maxItems: 1000 }, mode: { type: "string", enum: ["upsert", "create"] } } } } } },
        responses: { 200: json(envelope(ref("BulkResult"))), ...errors },
      },
    };
    paths[`${base}/{id}`] = {
      parameters: idParam,
      get: { tags: tag, summary: `Get ${o.label}`, responses: { 200: json(envelope(ref(name))), ...errors } },
      patch: { tags: tag, summary: `Update ${o.label} (merge; null clears a field)`, requestBody: body, responses: { 200: json(envelope(ref(name))), ...errors } },
      delete: { tags: tag, summary: `Delete ${o.label}`, responses: { 204: { description: "Deleted" }, ...errors } },
    };
    paths[`${base}/{id}/activities`] = {
      parameters: idParam,
      get: { tags: tag, summary: "Timeline + audit trail", responses: { 200: json(envelope({ type: "array", items: { type: "object" } })) } },
      post: {
        tags: tag,
        summary: "Log a note/call/email/whatsapp/meeting",
        requestBody: { content: { "application/json": { schema: { type: "object", properties: { type: { enum: ["note", "call", "email", "whatsapp", "meeting"] }, body: { type: "string" }, payload: { type: "object" } }, required: ["type"] } } } },
        responses: { 201: json(envelope({ type: "object" }), "Created") },
      },
    };
    paths[`/api/v1/objects/${o.key}/export`] = { get: { tags: tag, summary: `Stream all ${o.pluralLabel} as CSV`, responses: { 200: { description: "CSV", content: { "text/csv": {} } } } } };
    paths[`/api/v1/objects/${o.key}/import`] = {
      post: {
        tags: tag,
        summary: `Import ${o.pluralLabel} from CSV or a Google Sheet URL (upsert on unique fields)`,
        requestBody: {
          content: {
            "multipart/form-data": { schema: { type: "object", properties: { file: { type: "string", format: "binary" }, mode: { type: "string" }, mapping: { type: "string" } } } },
            "text/csv": { schema: { type: "string" } },
            "application/json": { schema: { type: "object", properties: { sheetUrl: { type: "string" }, mode: { type: "string" }, mapping: { type: "object" } } } },
          },
        },
        responses: { 201: json(envelope({ type: "object" })), ...errors },
      },
    };
  }

  paths["/api/v1/objects"] = { get: { tags: ["Schema"], summary: "List objects and their fields", responses: { 200: json(envelope({ type: "array", items: { type: "object" } })) } } };
  paths["/api/v1/search"] = { get: { tags: ["Search"], summary: "Search across all objects. Phone numbers match in any format (+91 98765 43210, 098765-43210, last 6+ digits)", parameters: [{ name: "q", in: "query", required: true, schema: { type: "string" } }], responses: { 200: json(envelope({ type: "array", items: { type: "object" } })) } } };
  for (const [path, ops] of Object.entries(adminPaths(objects, errors))) paths[path] = { ...paths[path], ...ops };
  paths["/api/hooks/{token}"] = {
    post: {
      tags: ["Webhooks"],
      summary: "Inbound webhook receiver (token in URL is the credential). JSON object, array, or form-encoded.",
      security: [],
      parameters: [{ name: "token", in: "path", required: true, schema: { type: "string" } }],
      requestBody: { content: { "application/json": { schema: {} } } },
      responses: { 202: json(envelope({ type: "object" }), "Accepted") },
    },
  };

  return {
    openapi: "3.1.0",
    info: {
      title: "Forwa CRM API",
      version: "1.0.0",
      description:
        "Everything in the UI is available here. Auth: `Authorization: Bearer crm_...`. Errors: `{ error: { code, message } }`. Outbound webhooks are signed: `X-CRM-Signature` = hex HMAC-SHA256(secret, `${X-CRM-Timestamp}.${body}`). MCP endpoint: `/api/mcp`.",
    },
    servers: [{ url: baseUrl }],
    webhooks: outboundEvents(),
    security: [{ bearer: [] }],
    components: { securitySchemes: { bearer: { type: "http", scheme: "bearer" } }, schemas },
    paths,
  };
}

/** Outbound webhook payloads (OpenAPI 3.1 `webhooks`). Every event uses the same envelope. */
function outboundEvents(): Record<string, unknown> {
  const envelope = (type: string, data: Schema): Schema => ({
    type: "object",
    properties: { id: { type: "string" }, type: { const: type }, workspaceId: { type: "string" }, occurredAt: { type: "string", format: "date-time" }, data },
  });
  const deliver = (summary: string, data: Schema) => (type: string) => ({
    post: { summary, requestBody: { content: { "application/json": { schema: envelope(type, data) } } }, responses: { 200: { description: "Any 2xx acknowledges the delivery" } } },
  });
  return {
    "record.re_enquired": deliver("An upsert (webhook, import, REST PUT/bulk, MCP) matched an existing lead: enquiry_count went up", {
      type: "object",
      properties: {
        recordId: { type: "string" },
        source: { type: "string", description: "Write source: webhook, import:csv, api_key, mcp…" },
        via: { type: "string", description: "utm_source of this enquiry, else the touch source (webhook name, csv import…)" },
        enquiryCount: { type: "integer" },
        utm: { type: "object", description: "Attribution sent with this enquiry: utm_source…utm_term, landing_page" },
        record: { type: "object" },
      },
    })("record.re_enquired"),
  };
}
