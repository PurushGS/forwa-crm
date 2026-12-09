import { and, eq } from "drizzle-orm";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { POST as mcpPOST } from "@/app/api/mcp/route";
import { PATCH as keyPATCH } from "@/app/api/v1/api-keys/[id]/route";
import { GET as keysGET, POST as keysPOST } from "@/app/api/v1/api-keys/route";
import { GET as auditExportsGET } from "@/app/api/v1/audit/exports/route";
import { GET as auditGET } from "@/app/api/v1/audit/route";
import { GET as exportGET } from "@/app/api/v1/objects/[object]/export/route";
import { GET as activitiesGET } from "@/app/api/v1/objects/[object]/records/[id]/activities/route";
import { DELETE as recordDELETE } from "@/app/api/v1/objects/[object]/records/[id]/route";
import { POST as bulkPOST } from "@/app/api/v1/objects/[object]/records/bulk/route";
import { POST as createPOST } from "@/app/api/v1/objects/[object]/records/route";
import { db } from "@/server/db/client";
import { exportLogs, notifications } from "@/server/db/schema";
import { exportAuditConfig, listExportLogs } from "@/server/modules/audit/service";
import { exportCsv } from "@/server/modules/exports/service";
import { bulkWrite } from "@/server/modules/records/bulk";
import { createTeam } from "@/server/modules/teams/service";
import { call, setupWorkspace, type TestWorkspace } from "./helpers";

let ws: TestWorkspace;
let adminCookie: { cookie: string };
const N = 2500;

type Key = { id: string; key: string; kind: string; teamId: string | null; writeBudgetPerHour: number | null };
async function newKey(body: Record<string, unknown>): Promise<Key> {
  const res = await call(keysPOST, { method: "POST", body, headers: adminCookie });
  expect(res.status).toBe(201);
  return res.json!.data as Key;
}
const bearer = (k: Key) => ({ authorization: `Bearer ${k.key}` });

beforeAll(async () => {
  ws = await setupWorkspace();
  adminCookie = { cookie: await ws.cookieFor(0) };
  for (let i = 0; i < N; i += 1000) {
    await bulkWrite(ws.admin, "lead", Array.from({ length: Math.min(1000, N - i) }, (_, j) => ({ data: { name: `Export ${i + j}`, city: "Surat" } })), { mode: "create", source: "test" });
  }
});

const logRow = async (id: string) => (await db.select().from(exportLogs).where(eq(exportLogs.id, id)))[0];
const latestLog = async () => (await listExportLogs(ws.admin, { limit: 1 }))[0];

describe("F4 export audit", () => {
  afterEach(() => {
    exportAuditConfig.largeExportRows = 10_000;
  });

  it("logs a completed export with row count, bytes and filters, and notifies admins when it is large", async () => {
    exportAuditConfig.largeExportRows = 2000;
    const filters = [{ field: "city", op: "eq", value: "Surat" }];
    const { stream } = await exportCsv(ws.manager, "lead", { filters });
    const started = await latestLog();
    expect(started).toMatchObject({ status: "started", objectKey: "lead", actorLabel: ws.manager.label, via: "session" });
    const text = await new Response(stream).text();

    const row = await logRow(started.id);
    expect(row).toMatchObject({ status: "completed", rowCount: N, bytes: Buffer.byteLength(text), actorId: ws.manager.userId, format: "csv" });
    expect(row.query).toMatchObject({ filters });
    expect(row.finishedAt).toBeInstanceOf(Date);

    const notes = await db.select().from(notifications).where(and(eq(notifications.workspaceId, ws.workspace.id), eq(notifications.type, "export.large")));
    expect(notes.map((n) => n.userId)).toEqual([ws.admin.userId]);
    expect(notes[0].title).toContain("2,500 lead records");
  });

  it("logs a cancelled export with the rows pulled so far", async () => {
    const { stream } = await exportCsv(ws.admin, "lead", { filters: [{ field: "city", op: "eq", value: "Surat" }] });
    const id = (await latestLog()).id;
    const reader = stream.getReader();
    await reader.read(); // header
    await reader.read(); // first 1,000-row batch
    await reader.cancel();
    const row = await logRow(id);
    expect(row.status).toBe("cancelled");
    expect(row.rowCount).toBeGreaterThanOrEqual(1000);
    expect(row.rowCount).toBeLessThan(N);
    expect(row.rowCount % 1000).toBe(0);
    expect(row.finishedAt).toBeInstanceOf(Date);
  });

  it("GET /audit/exports and /audit are admin-only; export via REST is logged with the API key", async () => {
    const key = await newKey({ name: "Exporter", role: "manager", kind: "integration" });
    const res = await call(exportGET, { path: "/api/v1/objects/lead/export?q=export%201", params: { object: "lead" }, headers: bearer(key) });
    expect(res.status).toBe(200);

    const list = await call(auditExportsGET, { path: "/api/v1/audit/exports", headers: adminCookie });
    expect(list.status).toBe(200);
    const [latest] = list.json!.data as { apiKeyId: string; actorLabel: string; via: string; status: string; rowCount: number; query: { q: string } }[];
    expect(latest).toMatchObject({ apiKeyId: key.id, actorLabel: "API key: Exporter", via: "api_key", status: "completed", query: { q: "export 1" } });
    expect(latest.rowCount).toBeGreaterThan(0);

    for (const i of [1, 2, 4]) {
      expect((await call(auditExportsGET, { path: "/api/v1/audit/exports", headers: { cookie: await ws.cookieFor(i) } })).status).toBe(403);
      expect((await call(auditGET, { path: "/api/v1/audit", headers: { cookie: await ws.cookieFor(i) } })).status).toBe(403);
    }
    expect((await call(auditExportsGET, { path: "/api/v1/audit/exports", headers: bearer(key) })).status).toBe(403);

    const feed = await call(auditGET, { path: "/api/v1/audit", headers: adminCookie });
    const types = (feed.json!.data as { type: string }[]).map((e) => e.type);
    expect(types).toEqual(expect.arrayContaining(["export", "api_key.created"]));
  });
});

describe("F5 AI actor identity", () => {
  it("exposes kind, team scope and write budget on API keys", async () => {
    const team = await createTeam(ws.admin, { name: "Bots" });
    const ai = await newKey({ name: "Claude", role: "manager", kind: "ai_agent", teamId: team.id });
    expect(ai).toMatchObject({ kind: "ai_agent", teamId: team.id, writeBudgetPerHour: 1000 });
    const plain = await newKey({ name: "Zapier" });
    expect(plain).toMatchObject({ kind: "user", teamId: null, writeBudgetPerHour: null });

    const bad = await call(keysPOST, { method: "POST", body: { name: "X", teamId: "00000000-0000-4000-8000-000000000000" }, headers: adminCookie });
    expect(bad.status).toBe(422);
    const badKind = await call(keysPOST, { method: "POST", body: { name: "X", kind: "robot" }, headers: adminCookie });
    expect(badKind.status).toBe(422);

    const listed = (await call(keysGET, { headers: adminCookie })).json!.data as Key[];
    expect(listed.find((k) => k.id === ai.id)).toMatchObject({ kind: "ai_agent", teamId: team.id });
    expect(listed.find((k) => k.id === ai.id)).not.toHaveProperty("key");
  });

  it("labels AI key activities as 'AI · <name>' with actorKind ai_agent", async () => {
    const ai = await newKey({ name: "Claude", role: "manager", kind: "ai_agent" });
    const created = await call(createPOST, { method: "POST", body: { data: { name: "AI Lead" } }, params: { object: "lead" }, headers: bearer(ai) });
    expect(created.status).toBe(201);
    const id = (created.json!.data as { id: string }).id;
    const acts = (await call(activitiesGET, { params: { object: "lead", id }, headers: adminCookie })).json!.data as { actorLabel: string; actorKind: string; apiKeyId: string }[];
    expect(acts[0]).toMatchObject({ actorLabel: "AI · Claude", actorKind: "ai_agent", apiKeyId: ai.id });

    const human = await call(createPOST, { method: "POST", body: { data: { name: "Human Lead" } }, params: { object: "lead" }, headers: adminCookie });
    const hid = (human.json!.data as { id: string }).id;
    const hActs = (await call(activitiesGET, { params: { object: "lead", id: hid }, headers: adminCookie })).json!.data as { actorKind: string | null }[];
    expect(hActs[0].actorKind).toBeNull();
  });

  it("enforces the per-key hourly write budget with a 429", async () => {
    const ai = await newKey({ name: "Runaway", role: "manager", kind: "ai_agent", writeBudgetPerHour: 3 });
    expect(ai.writeBudgetPerHour).toBe(3);
    const create = (name: string) => call(createPOST, { method: "POST", body: { data: { name } }, params: { object: "lead" }, headers: bearer(ai) });
    for (const n of ["B1", "B2"]) expect((await create(n)).status).toBe(201);

    // A bulk write that would cross the budget is refused whole, and nothing is written.
    const bulk = await call(bulkPOST, { method: "POST", body: { mode: "create", records: [{ data: { name: "B3" } }, { data: { name: "B4" } }] }, params: { object: "lead" }, headers: bearer(ai) });
    expect(bulk.status).toBe(429);

    const third = await create("B3");
    expect(third.status).toBe(201);
    const over = await create("B4");
    expect(over.status).toBe(429);
    expect(over.json?.error?.code).toBe("rate_limited");
    expect(over.json?.error?.message).toMatch(/Write budget exceeded: AI · Runaway may write 3 records per hour/);
    expect(Number(over.headers.get("retry-after"))).toBeGreaterThan(0);

    // Deletes count too.
    const del = await call(recordDELETE, { method: "DELETE", params: { object: "lead", id: (third.json!.data as { id: string }).id }, headers: bearer(ai) });
    expect(del.status).toBe(429);

    // Raising the budget lets the key write again; other keys are unaffected.
    const patched = await call(keyPATCH, { method: "PATCH", params: { id: ai.id }, body: { writeBudgetPerHour: 10 }, headers: adminCookie });
    expect(patched.json?.data).toMatchObject({ writeBudgetPerHour: 10, kind: "ai_agent" });
    expect((await create("B4")).status).toBe(201);
    const other = await newKey({ name: "Other", role: "manager" });
    expect((await call(createPOST, { method: "POST", body: { data: { name: "Free" } }, params: { object: "lead" }, headers: bearer(other) })).status).toBe(201);
  });

  it("MCP tools/call with an ai_agent key attributes the activity and returns performedBy", async () => {
    const ai = await newKey({ name: "Claude Desktop", role: "manager", kind: "ai_agent" });
    const rpc = (body: unknown) => call(mcpPOST, { method: "POST", body, headers: { accept: "application/json, text/event-stream", ...bearer(ai) } });

    const created = JSON.parse((await rpc({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "create_record", arguments: { object: "lead", data: { name: "Mcp AI Lead" } } } })).text).result;
    expect(created.isError).toBeUndefined();
    const rec = JSON.parse(created.content[0].text);
    const identity = { label: "AI · Claude Desktop", kind: "ai_agent", apiKeyId: ai.id, role: "manager" };
    expect(JSON.parse(created.content[1].text).performedBy).toMatchObject(identity);
    expect(created._meta.performedBy).toMatchObject(identity);

    const note = JSON.parse((await rpc({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "add_note", arguments: { object: "lead", id: rec.id, body: "Qualified by AI" } } })).text).result;
    expect(JSON.parse(note.content[0].text)).toMatchObject({ actorLabel: "AI · Claude Desktop", actorKind: "ai_agent" });

    const acts = (await call(activitiesGET, { params: { object: "lead", id: rec.id }, headers: adminCookie })).json!.data as { type: string; actorLabel: string; actorKind: string }[];
    expect(acts.map((a) => a.type).sort()).toEqual(["created", "note"]);
    for (const a of acts) expect(a).toMatchObject({ actorLabel: "AI · Claude Desktop", actorKind: "ai_agent" });

    const who = JSON.parse((await rpc({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "whoami", arguments: {} } })).text).result;
    expect(JSON.parse(who.content[0].text)).toMatchObject({ ...identity, permissions: expect.arrayContaining(["records.write"]) });
  });
});
