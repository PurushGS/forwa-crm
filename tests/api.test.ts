import { beforeAll, describe, expect, it } from "vitest";
import { DELETE as keyDELETE } from "@/app/api/v1/api-keys/[id]/route";
import { POST as keysPOST } from "@/app/api/v1/api-keys/route";
import { GET as meGET } from "@/app/api/v1/me/route";
import { POST as bulkPOST } from "@/app/api/v1/objects/[object]/records/bulk/route";
import { GET as listGET, POST as createPOST, PUT as upsertPUT } from "@/app/api/v1/objects/[object]/records/route";
import { GET as openapiGET } from "@/app/api/v1/openapi.json/route";
import { POST as mcpPOST } from "@/app/api/mcp/route";
import { call, setupWorkspace, type TestWorkspace } from "./helpers";

let ws: TestWorkspace;
let key: string;
let keyId: string;
const bearer = () => ({ authorization: `Bearer ${key}` });

beforeAll(async () => {
  ws = await setupWorkspace();
  const res = await call(keysPOST, { method: "POST", body: { name: "Zapier" }, headers: { cookie: await ws.cookieFor(0) } });
  expect(res.status).toBe(201);
  ({ key, id: keyId } = res.json!.data as { key: string; id: string });
});

describe("REST API", () => {
  it("authenticates by session cookie and by API key; rejects anonymous", async () => {
    const me = await call(meGET, { headers: { cookie: await ws.cookieFor(0) } });
    expect(me.json?.data).toMatchObject({ user: { role: "admin" }, workspace: { id: ws.workspace.id } });
    expect((await call(listGET, { path: "/api/v1/objects/lead/records", params: { object: "lead" } })).status).toBe(401);
    expect((await call(listGET, { path: "/api/v1/objects/lead/records", params: { object: "lead" }, headers: { authorization: "Bearer crm_bad_key" } })).status).toBe(401);
    expect((await call(meGET, { headers: { cookie: "crm_session=forged.jwt.value" } })).status).toBe(401);
  });

  it("creates, upserts and lists through the envelope", async () => {
    const created = await call(createPOST, { method: "POST", body: { data: { name: "Api Lead", email: "api@x.com" } }, params: { object: "lead" }, headers: bearer() });
    expect(created.status).toBe(201);
    expect(created.json?.data).toMatchObject({ objectKey: "lead", data: { email: "api@x.com" }, ownerId: null, source: "api_key" });

    const up = await call(upsertPUT, { method: "PUT", body: { data: { email: "API@x.com", city: "Pune" } }, params: { object: "lead" }, headers: bearer() });
    expect(up.status).toBe(200);
    expect(up.json?.meta).toEqual({ created: false });

    const list = await call(listGET, { path: `/api/v1/objects/lead/records?filters=${encodeURIComponent(JSON.stringify([{ field: "city", op: "eq", value: "Pune" }]))}&sort=name:asc`, params: { object: "lead" }, headers: bearer() });
    expect(list.json?.meta).toMatchObject({ page: 1, total: 1 });

    const bad = await call(createPOST, { method: "POST", body: { data: { name: "X", email: "bad" } }, params: { object: "lead" }, headers: bearer() });
    expect(bad.status).toBe(422);
    expect(bad.json?.error).toMatchObject({ code: "validation_failed", details: { fields: { email: expect.any(String) } } });

    const malformed = await call(createPOST, { method: "POST", raw: "{oops", headers: { ...bearer(), "content-type": "application/json" }, params: { object: "lead" } });
    expect(malformed.status).toBe(400);
    const unknownObj = await call(listGET, { params: { object: "spaceship" }, headers: bearer() });
    expect(unknownObj.status).toBe(404);
  });

  it("bulk endpoint returns per-row results", async () => {
    const res = await call(bulkPOST, { method: "POST", body: { records: [{ data: { name: "B1", email: "b1@x.com" } }, { data: { name: "B2", email: "b1@x.com" } }, { data: { email: "b3@x.com" } }] }, params: { object: "lead" }, headers: bearer() });
    expect(res.json?.data).toMatchObject({ created: 1, failed: 1 });
  });

  it("serves OpenAPI generated from live metadata", async () => {
    const res = await call(openapiGET, { headers: bearer() });
    const spec = JSON.parse(res.text);
    expect(spec.openapi).toBe("3.1.0");
    expect(spec.paths["/api/v1/objects/lead/records"].put.summary).toContain("email");
    expect(spec.components.schemas.LeadData.properties.stage.enum).toContain("qualified");
  });

  it("revoked keys stop working immediately", async () => {
    const other = await call(keysPOST, { method: "POST", body: { name: "Temp" }, headers: bearer() });
    const temp = other.json!.data as { key: string; id: string };
    expect((await call(keyDELETE, { method: "DELETE", params: { id: temp.id }, headers: bearer() })).status).toBe(204);
    expect((await call(listGET, { params: { object: "lead" }, headers: { authorization: `Bearer ${temp.key}` } })).status).toBe(401);
    expect(keyId).toBeTruthy();
  });
});

describe("MCP endpoint", () => {
  const rpc = (body: unknown, auth = true) =>
    call(mcpPOST, { method: "POST", body, headers: { accept: "application/json, text/event-stream", ...(auth ? bearer() : {}) } });

  it("requires auth", async () => {
    expect((await rpc({ jsonrpc: "2.0", id: 1, method: "tools/list" }, false)).status).toBe(401);
  });

  it("initializes, lists tools and calls them against the record service", async () => {
    const init = await rpc({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } } });
    expect(init.status).toBe(200);
    expect(JSON.parse(init.text).result.serverInfo.name).toBe("forwa-crm");

    const tools = JSON.parse((await rpc({ jsonrpc: "2.0", id: 2, method: "tools/list" })).text).result.tools.map((t: { name: string }) => t.name);
    expect(tools).toEqual(expect.arrayContaining(["list_objects", "upsert_record", "list_records", "add_note", "bulk_upsert", "create_task"]));

    const up = JSON.parse((await rpc({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "upsert_record", arguments: { object: "lead", data: { name: "Mcp Lead", email: "mcp@x.com", stage: "qualified" } } } })).text);
    const rec = JSON.parse(up.result.content[0].text).record;
    expect(rec.data).toMatchObject({ email: "mcp@x.com", stage: "qualified" });

    const list = JSON.parse((await rpc({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "list_records", arguments: { object: "lead", filters: [{ field: "stage", op: "eq", value: "qualified" }] } } })).text);
    expect(JSON.parse(list.result.content[0].text).records.map((r: { id: string }) => r.id)).toContain(rec.id);

    const err = JSON.parse((await rpc({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "create_record", arguments: { object: "lead", data: { name: "x", email: "bad" } } } })).text);
    expect(err.result.isError).toBe(true);
    expect(err.result.content[0].text).toMatch(/^validation_failed/);
  });
});

describe("Idempotency-Key", () => {
  it("replays the first response and refuses key reuse for a different body", async () => {
    const headers = { ...bearer(), "idempotency-key": "order-123" };
    const body = { data: { name: "Idem" } }; // no unique fields: a retry would otherwise duplicate
    const first = await call(createPOST, { method: "POST", body, params: { object: "lead" }, headers });
    const second = await call(createPOST, { method: "POST", body, params: { object: "lead" }, headers });
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(second.headers.get("idempotent-replayed")).toBe("true");
    expect((second.json!.data as { id: string }).id).toBe((first.json!.data as { id: string }).id);
    const list = await call(listGET, { path: `/api/v1/objects/lead/records?q=idem`, params: { object: "lead" }, headers: bearer() });
    expect(list.json?.meta?.total).toBe(1);

    const reused = await call(createPOST, { method: "POST", body: { data: { name: "Different" } }, params: { object: "lead" }, headers });
    expect(reused.status).toBe(422);
  });

  it("does not cache failures, so a corrected retry can succeed", async () => {
    const headers = { ...bearer(), "idempotency-key": "retry-me" };
    const bad = await call(createPOST, { method: "POST", body: { data: {} }, params: { object: "lead" }, headers });
    expect(bad.status).toBe(422);
    const fixed = await call(createPOST, { method: "POST", body: { data: { name: "Fixed" } }, params: { object: "lead" }, headers });
    expect(fixed.status).toBe(201);
    expect(fixed.headers.get("idempotent-replayed")).toBeNull();
  });
});
