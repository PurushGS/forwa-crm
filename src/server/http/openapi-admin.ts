import { z } from "zod";
import { apiKeyInputSchema } from "../modules/apikeys/service";
import { markReadSchema } from "../modules/notifications/service";
import { availabilitySchema, routingRuleInputSchema } from "../modules/routing/service";
import { fieldInputSchema, fieldPatchSchema, objectInputSchema, type ObjectDef } from "../modules/metadata/service";
import { taskInputSchema, taskPatchSchema } from "../modules/tasks/service";
import { teamInputSchema, teamPatchSchema } from "../modules/teams/service";
import { userInputSchema } from "../modules/users/service";
import { viewInputSchema, viewPatchSchema } from "../modules/views/service";
import { inboundInputSchema, inboundPatchSchema } from "../modules/webhooks/inbound";
import { outboundInputSchema, outboundPatchSchema } from "../modules/webhooks/outbound";

type Schema = Record<string, unknown>;
type Op = { summary: string; tag: string; body?: z.ZodType; status?: 200 | 201 | 204; query?: string[] };
type Method = "get" | "post" | "put" | "patch" | "delete";

/** Schema, integration and workspace endpoints. Request bodies come from the same zod schemas the routes parse. */
const OPS: Record<string, Partial<Record<Method, Op>>> = {
  "/api/v1/me": { get: { tag: "Workspace", summary: "Current user (with `available`), workspace and permissions" } },
  "/api/v1/me/availability": { patch: { tag: "Workspace", summary: "Check in/out for lead routing: {available}", body: availabilitySchema } },
  "/api/v1/users": {
    get: { tag: "Workspace", summary: "List users" },
    post: { tag: "Workspace", summary: "Create a user (admin)", body: userInputSchema, status: 201 },
  },
  "/api/v1/teams": {
    get: { tag: "Workspace", summary: "List teams with member ids" },
    post: { tag: "Workspace", summary: "Create a team (admin); memberIds moves those users into it", body: teamInputSchema, status: 201 },
  },
  "/api/v1/teams/{id}": {
    get: { tag: "Workspace", summary: "Get a team" },
    patch: { tag: "Workspace", summary: "Update a team (admin); memberIds replaces the membership", body: teamPatchSchema },
    delete: { tag: "Workspace", summary: "Delete a team (admin); members become team-less", status: 204 },
  },
  "/api/v1/notifications": { get: { tag: "Notifications", summary: "My notifications, newest first; meta.unread is the unread count", query: ["unread", "limit"] } },
  "/api/v1/notifications/read": { post: { tag: "Notifications", summary: "Mark notifications read: {ids} or {all: true}", body: markReadSchema } },
  "/api/v1/objects": { post: { tag: "Schema", summary: "Create an object (admin)", body: objectInputSchema, status: 201 } },
  "/api/v1/objects/{object}/fields": { post: { tag: "Schema", summary: "Add a field (admin)", body: fieldInputSchema, status: 201 } },
  "/api/v1/objects/{object}/fields/{fieldKey}": {
    patch: { tag: "Schema", summary: "Update a field; omitted properties are unchanged", body: fieldPatchSchema },
    delete: { tag: "Schema", summary: "Delete a field", status: 204 },
  },
  "/api/v1/objects/{object}/routing": {
    get: { tag: "Schema", summary: "Lead routing rule for the object (admin); disabled default when none is stored" },
    put: { tag: "Schema", summary: "Replace the routing rule (admin): enabled, teamId, fallbackOwnerId, applyToSources, onlyAvailable", body: routingRuleInputSchema },
  },
  "/api/v1/objects/{object}/views": {
    get: { tag: "Views", summary: "List saved views" },
    post: { tag: "Views", summary: "Create a saved view", body: viewInputSchema, status: 201 },
  },
  "/api/v1/views/{id}": {
    patch: { tag: "Views", summary: "Update a saved view; omitted properties are unchanged", body: viewPatchSchema },
    delete: { tag: "Views", summary: "Delete a saved view", status: 204 },
  },
  "/api/v1/tasks": {
    get: { tag: "Tasks", summary: "List tasks", query: ["assignee", "status", "recordId"] },
    post: { tag: "Tasks", summary: "Create a task", body: taskInputSchema, status: 201 },
  },
  "/api/v1/tasks/{id}": { patch: { tag: "Tasks", summary: "Update a task", body: taskPatchSchema } },
  "/api/v1/imports": { get: { tag: "Imports", summary: "List import jobs" } },
  "/api/v1/imports/{id}": { get: { tag: "Imports", summary: "Get an import job" } },
  "/api/v1/api-keys": {
    get: { tag: "Integrations", summary: "List API keys (admin)" },
    post: { tag: "Integrations", summary: "Create an API key; the plaintext key is returned once", body: apiKeyInputSchema, status: 201 },
  },
  "/api/v1/api-keys/{id}": { delete: { tag: "Integrations", summary: "Revoke an API key", status: 204 } },
  "/api/v1/webhooks/inbound": {
    get: { tag: "Webhooks", summary: "List inbound webhooks" },
    post: { tag: "Webhooks", summary: "Create an inbound webhook", body: inboundInputSchema, status: 201 },
  },
  "/api/v1/webhooks/inbound/{id}": {
    patch: { tag: "Webhooks", summary: "Update an inbound webhook; omitted properties are unchanged", body: inboundPatchSchema },
    delete: { tag: "Webhooks", summary: "Delete an inbound webhook", status: 204 },
  },
  "/api/v1/webhooks/inbound/{id}/events": { get: { tag: "Webhooks", summary: "Recent inbound events" } },
  "/api/v1/webhooks/outbound": {
    get: { tag: "Webhooks", summary: "List outbound subscriptions" },
    post: { tag: "Webhooks", summary: "Create an outbound subscription; the signing secret is returned once", body: outboundInputSchema, status: 201 },
  },
  "/api/v1/webhooks/outbound/{id}": {
    patch: { tag: "Webhooks", summary: "Update an outbound subscription; omitted properties are unchanged", body: outboundPatchSchema },
    delete: { tag: "Webhooks", summary: "Delete an outbound subscription", status: 204 },
  },
  "/api/v1/webhooks/outbound/{id}/deliveries": { get: { tag: "Webhooks", summary: "Recent deliveries" } },
  "/api/v1/openapi.json": { get: { tag: "Meta", summary: "This document" } },
};

const bodySchema = (s: z.ZodType) => z.toJSONSchema(s, { io: "input", unrepresentable: "any", target: "draft-2020-12" }) as Schema;

function operation(op: Op, path: string, errors: Schema): Schema {
  const params = [...path.matchAll(/\{(\w+)\}/g)].map((m) => ({ name: m[1], in: "path", required: true, schema: { type: "string" } }));
  const query = (op.query ?? []).map((name) => ({ name, in: "query", schema: { type: "string" } }));
  const status = op.status ?? 200;
  const ok = status === 204 ? { description: "No content" } : { description: "OK", content: { "application/json": { schema: { type: "object", properties: { data: {} } } } } };
  return {
    tags: [op.tag],
    summary: op.summary,
    ...(params.length || query.length ? { parameters: [...params, ...query] } : {}),
    ...(op.body ? { requestBody: { required: true, content: { "application/json": { schema: bodySchema(op.body) } } } } : {}),
    responses: { [status]: ok, ...errors },
  };
}

/** Paths under `/objects/{object}` are expanded per live object, like the record endpoints. */
export function adminPaths(objects: ObjectDef[], errors: Schema): Record<string, Schema> {
  const out: Record<string, Schema> = {};
  for (const [template, ops] of Object.entries(OPS)) {
    const concrete = template.includes("{object}") ? objects.map((o) => template.replace("{object}", o.key)) : [template];
    for (const path of concrete) {
      out[path] = Object.fromEntries(Object.entries(ops).map(([method, op]) => [method, operation(op, path, errors)]));
    }
  }
  return out;
}
