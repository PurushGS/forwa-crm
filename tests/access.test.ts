import { beforeAll, describe, expect, it } from "vitest";
import { GET as meGET } from "@/app/api/v1/me/route";
import { GET as exportGET } from "@/app/api/v1/objects/[object]/export/route";
import { GET as recordGET, PATCH as recordPATCH } from "@/app/api/v1/objects/[object]/records/[id]/route";
import { GET as activitiesGET } from "@/app/api/v1/objects/[object]/records/[id]/activities/route";
import { POST as bulkPOST } from "@/app/api/v1/objects/[object]/records/bulk/route";
import { GET as listGET } from "@/app/api/v1/objects/[object]/records/route";
import { POST as viewsPOST } from "@/app/api/v1/objects/[object]/views/route";
import { DELETE as roleDELETE, PATCH as rolePATCH } from "@/app/api/v1/roles/[key]/route";
import { GET as rolesGET, POST as rolesPOST } from "@/app/api/v1/roles/route";
import { GET as searchGET } from "@/app/api/v1/search/route";
import { GET as tasksGET, POST as tasksPOST } from "@/app/api/v1/tasks/route";
import { PATCH as userPATCH } from "@/app/api/v1/users/[id]/route";
import { GET as assignedViewsGET } from "@/app/api/v1/views/route";
import { DELETE as viewDELETE } from "@/app/api/v1/views/[id]/route";
import { POST as mcpPOST } from "@/app/api/mcp/route";
import type { Actor } from "@/server/auth/actor";
import { can } from "@/server/auth/policy";
import { recordAccess } from "@/server/modules/access/service";
import { getObject } from "@/server/modules/metadata/service";
import { createRecord, getRecord, listRecords, updateRecord } from "@/server/modules/records/service";
import { getRoleDef, updateRole } from "@/server/modules/roles/service";
import { searchRecords } from "@/server/modules/search/service";
import { createTask, listTasks } from "@/server/modules/tasks/service";
import { createTeam, updateTeam } from "@/server/modules/teams/service";
import { createUser } from "@/server/modules/users/service";
import { createView, deleteView } from "@/server/modules/views/service";
import { createSessionToken, SESSION_COOKIE } from "@/server/auth/session";
import { call, setupWorkspace, type TestWorkspace } from "./helpers";

let ws: TestWorkspace;
let lead: Actor; // team_lead of "North" (members: lead, agent1)
let leadCookie: string;
let teamId: string;
const rec: Record<string, string> = {};

const cookie = async (userId: string) => ({ cookie: `${SESSION_COOKIE}=${await createSessionToken(userId)}` });
const as = (i: number) => ws.cookieFor(i).then((c) => ({ cookie: c }));
const ids = (list: { id: string }[]) => list.map((r) => r.id).sort();
const listVia = async (headers: Record<string, string>, query = "") => {
  const res = await call(listGET, { path: `/api/v1/objects/lead/records${query}`, params: { object: "lead" }, headers });
  return { status: res.status, ids: ids((res.json?.data ?? []) as { id: string }[]), meta: res.json?.meta };
};
const exportVia = async (headers: Record<string, string>) => {
  const res = await call(exportGET, { path: "/api/v1/objects/lead/export?format=csv", params: { object: "lead" }, headers });
  const rows = res.status === 200 ? res.text.trim().split(/\r?\n/).slice(1).map((l) => l.split(",")[0]) : [];
  return { status: res.status, ids: rows.sort() };
};
const mcp = async (headers: Record<string, string>, name: string, args: Record<string, unknown>) => {
  const res = await call(mcpPOST, { method: "POST", body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, headers: { accept: "application/json, text/event-stream", ...headers } });
  const out = JSON.parse(res.text).result;
  return { isError: !!out.isError, body: out.isError ? out.content[0].text : JSON.parse(out.content[0].text) };
};
const grant = (role: string, permissions: string[], headers: Record<string, string>) => call(rolePATCH, { method: "PATCH", params: { key: role }, body: { permissions }, headers });

beforeAll(async () => {
  ws = await setupWorkspace();
  const tl = await createUser(ws.admin, { name: "Lead North", email: `lead-${ws.workspace.id}@test.dev`, role: "team_lead", password: "password123" });
  lead = { workspaceId: ws.workspace.id, userId: tl.id, role: "team_lead", label: tl.name, via: "session" };
  leadCookie = (await cookie(tl.id)).cookie;
  teamId = (await createTeam(ws.admin, { name: "North", leadUserId: tl.id, memberIds: [tl.id, ws.agent1.userId!] })).id;
  const mk = async (key: string, name: string, ownerId: string | null, city: string) =>
    (rec[key] = (await createRecord(ws.admin, "lead", { data: { name, email: `${key}@scope.dev`, city }, ownerId })).id);
  await mk("a1", "Scope A1 Mumbai", ws.agent1.userId, "Mumbai");
  await mk("a1d", "Scope A1 Delhi", ws.agent1.userId, "Delhi");
  await mk("a2", "Scope A2 Mumbai", ws.agent2.userId, "Mumbai");
  await mk("tl", "Scope Lead Pune", tl.id, "Pune");
  await mk("none", "Scope Unassigned", null, "Mumbai");
});

describe("F2 roles as data", () => {
  it("seeds the built-in roles with export for admin and manager only", async () => {
    const res = await call(rolesGET, { headers: await as(2) });
    const roles = res.json!.data as { key: string; permissions: string[]; recordScope: string; isSystem: boolean }[];
    expect(roles.map((r) => r.key)).toEqual(expect.arrayContaining(["admin", "manager", "agent", "marketing", "team_lead", "ops", "finance", "leadership"]));
    const byKey = Object.fromEntries(roles.map((r) => [r.key, r]));
    expect(roles.filter((r) => r.permissions.includes("records.export")).map((r) => r.key).sort()).toEqual(["admin", "manager"]);
    expect(byKey.agent.recordScope).toBe("own");
    expect(byKey.team_lead).toMatchObject({ recordScope: "team", permissions: expect.arrayContaining(["records.reassign"]) });
    for (const k of ["ops", "finance", "leadership"]) expect(byKey[k]).toMatchObject({ recordScope: "all", permissions: [] });
  });

  it("/me reports the role's permissions and scope", async () => {
    const me = await call(meGET, { headers: await as(2) });
    expect(me.json?.data).toMatchObject({ user: { role: "agent" }, permissions: ["records.write"], scope: "own" });
  });

  it("marketing export is 403 by default and allowed once an admin grants it, without a restart", async () => {
    const mkt = await as(4);
    expect((await exportVia(mkt)).status).toBe(403);
    const before = (await getRoleDef(ws.workspace.id, "marketing")).permissions;
    expect((await grant("marketing", [...before, "records.export"], await as(0))).status).toBe(200);
    const after = await exportVia(mkt);
    expect(after.status).toBe(200);
    expect(after.ids).toEqual([rec.a1, rec.a1d, rec.a2, rec.none, rec.tl].sort());
    expect((await grant("marketing", before, await as(0))).status).toBe(200);
    expect((await exportVia(mkt)).status).toBe(403);
  });

  it("scope changes apply on the next request", async () => {
    const agent = await as(2);
    expect((await listVia(agent)).ids).toEqual([rec.a1, rec.a1d].sort());
    await call(rolePATCH, { method: "PATCH", params: { key: "agent" }, body: { recordScope: "all" }, headers: await as(0) });
    expect((await listVia(agent)).ids).toHaveLength(5);
    await call(rolePATCH, { method: "PATCH", params: { key: "agent" }, body: { recordScope: "own" }, headers: await as(0) });
    expect((await listVia(agent)).ids).toEqual([rec.a1, rec.a1d].sort());
  });

  it("read-only roles see everything and change nothing", async () => {
    const ops = await createUser(ws.admin, { name: "Ops", email: `ops-${ws.workspace.id}@test.dev`, role: "ops", password: "password123" });
    const h = await cookie(ops.id);
    expect((await listVia(h)).ids).toHaveLength(5);
    const patch = await call(recordPATCH, { method: "PATCH", params: { object: "lead", id: rec.a1 }, body: { data: { city: "X" } }, headers: h });
    expect(patch.status).toBe(403);
    expect((await exportVia(h)).status).toBe(403);
  });

  it("custom roles: admin-only CRUD, validation, in-use and built-in protection", async () => {
    const admin = await as(0);
    expect((await call(rolesPOST, { method: "POST", body: { key: "intern", name: "Intern" }, headers: await as(1) })).status).toBe(403);
    const created = await call(rolesPOST, { method: "POST", body: { key: "intern", name: "Intern", permissions: ["records.write"], recordScope: "team" }, headers: admin });
    expect(created.status).toBe(201);
    expect((await call(rolesPOST, { method: "POST", body: { key: "intern", name: "Dup" }, headers: admin })).status).toBe(409);
    expect((await call(rolesPOST, { method: "POST", body: { key: "x", name: "X", permissions: ["records.fly"] }, headers: admin })).status).toBe(422);
    expect((await call(rolePATCH, { method: "PATCH", params: { key: "admin" }, body: { permissions: [] }, headers: admin })).status).toBe(422);
    expect((await call(roleDELETE, { method: "DELETE", params: { key: "agent" }, headers: admin })).status).toBe(422);

    const user = await call(userPATCH, { method: "PATCH", params: { id: ws.users[3].id }, body: { role: "intern" }, headers: admin });
    expect(user.status).toBe(200);
    expect((await call(roleDELETE, { method: "DELETE", params: { key: "intern" }, headers: admin })).status).toBe(409);
    expect((await call(userPATCH, { method: "PATCH", params: { id: ws.users[3].id }, body: { role: "nope" }, headers: admin })).status).toBe(422);
    await call(userPATCH, { method: "PATCH", params: { id: ws.users[3].id }, body: { role: "agent" }, headers: admin });
    expect((await call(roleDELETE, { method: "DELETE", params: { key: "intern" }, headers: admin })).status).toBe(204);
    // Admins can't lock themselves out.
    expect((await call(userPATCH, { method: "PATCH", params: { id: ws.users[0].id }, body: { role: "agent" }, headers: admin })).status).toBe(422);
  });

  it("can() resolves from the actor's permissions, falling back to built-in defaults", async () => {
    expect(can({ role: "marketing" }, "records.export")).toBe(false);
    expect(can({ role: "manager" }, "records.export")).toBe(true);
    expect(can({ role: "agent", permissions: ["records.export"] }, "records.export")).toBe(true);
    expect(can({ role: "custom_unknown" }, "records.write")).toBe(false);
  });
});

describe("F1 team visibility", () => {
  it("an agent sees only own records on every path: REST list/get, search, activities, export, MCP, bulk", async () => {
    const agent = await as(2);
    expect((await listVia(agent)).ids).toEqual([rec.a1, rec.a1d].sort());
    expect((await call(recordGET, { params: { object: "lead", id: rec.a2 }, headers: agent })).status).toBe(404);
    expect((await call(recordGET, { params: { object: "lead", id: rec.none }, headers: agent })).status).toBe(404);
    expect((await call(activitiesGET, { params: { object: "lead", id: rec.a2 }, headers: agent })).status).toBe(404);
    expect((await call(recordPATCH, { method: "PATCH", params: { object: "lead", id: rec.a2 }, body: { data: { city: "X" } }, headers: agent })).status).toBe(404);
    const search = await call(searchGET, { path: "/api/v1/search?q=scope", headers: agent });
    expect(ids(search.json!.data as { id: string }[])).toEqual([rec.a1, rec.a1d].sort());

    // Export is permission-gated; when granted to agents it is still scoped.
    expect((await exportVia(agent)).status).toBe(403);
    await grant("agent", ["records.write", "records.export"], await as(0));
    expect((await exportVia(agent)).ids).toEqual([rec.a1, rec.a1d].sort());
    await grant("agent", ["records.write"], await as(0));

    const mcpList = await mcp(agent, "list_records", { object: "lead" });
    expect(ids(mcpList.body.records)).toEqual([rec.a1, rec.a1d].sort());
    expect((await mcp(agent, "get_record", { object: "lead", id: rec.a2 })).isError).toBe(true);
    expect(ids(await mcp(agent, "search_records", { query: "scope" }).then((r) => r.body))).toEqual([rec.a1, rec.a1d].sort());
    expect((await mcp(agent, "update_record", { object: "lead", id: rec.a2, data: { city: "X" } })).isError).toBe(true);

    // Bulk upsert matching someone else's record fails that row instead of writing it.
    const bulk = await call(bulkPOST, { method: "POST", params: { object: "lead" }, body: { records: [{ data: { email: "a2@scope.dev", city: "Hacked" } }] }, headers: agent });
    expect(bulk.json?.data).toMatchObject({ updated: 0, failed: 1 });
    expect((await getRecord(ws.admin, "lead", rec.a2)).data.city).toBe("Mumbai");
  });

  it("tasks follow the same scope", async () => {
    await createTask(ws.admin, { title: "Call A2", assigneeId: ws.agent2.userId, recordId: rec.a2 });
    await createTask(ws.admin, { title: "Call A1", assigneeId: ws.agent1.userId, recordId: rec.a1 });
    const agentTasks = await call(tasksGET, { path: "/api/v1/tasks", headers: await as(2) });
    expect((agentTasks.json!.data as { title: string }[]).map((t) => t.title)).toEqual(["Call A1"]);
    const peek = await call(tasksPOST, { method: "POST", body: { title: "Peek", recordId: rec.a2 }, headers: await as(2) });
    expect(peek.status).toBe(404);
    expect((await mcp(await as(2), "list_tasks", {})).body.map((t: { title: string }) => t.title)).toEqual(["Call A1"]);
    // The team lead sees the team's tasks but not agent2's.
    expect((await listTasks(lead, {})).map((t) => t.title)).toEqual(["Call A1"]);
  });

  it("team scope: the lead sees own + team members' records, live as membership changes", async () => {
    expect((await listVia({ cookie: leadCookie })).ids).toEqual([rec.a1, rec.a1d, rec.tl].sort());
    expect(ids(await searchRecords(lead, "scope"))).toEqual([rec.a1, rec.a1d, rec.tl].sort());
    await expect(getRecord(lead, "lead", rec.a2)).rejects.toMatchObject({ code: "not_found" });
    expect((await mcp({ cookie: leadCookie }, "list_records", { object: "lead" })).body.records).toHaveLength(3);

    await updateTeam(ws.admin, teamId, { memberIds: [lead.userId!, ws.agent1.userId!, ws.agent2.userId!] });
    expect((await listRecords(lead, "lead", {})).records).toHaveLength(4);
    await updateTeam(ws.admin, teamId, { memberIds: [lead.userId!, ws.agent1.userId!] });
    expect((await listRecords(lead, "lead", {})).records).toHaveLength(3);
  });

  it("team leads reassign within their team only", async () => {
    const moved = await call(recordPATCH, { method: "PATCH", params: { object: "lead", id: rec.tl }, body: { ownerId: ws.agent1.userId }, headers: { cookie: leadCookie } });
    expect(moved.status).toBe(200);
    const out = await call(recordPATCH, { method: "PATCH", params: { object: "lead", id: rec.tl }, body: { ownerId: ws.agent2.userId }, headers: { cookie: leadCookie } });
    expect(out.status).toBe(403);
    await updateRecord(ws.admin, "lead", rec.tl, { ownerId: lead.userId });
    const bulk = await call(bulkPOST, { method: "POST", params: { object: "lead" }, body: { records: [{ data: { name: "Bulk TL", email: "bulk-tl@scope.dev" }, ownerId: ws.agent2.userId }] }, headers: { cookie: leadCookie } });
    expect(bulk.json?.data).toMatchObject({ created: 0, failed: 1 });
  });

  it("API keys without a user see nothing under own scope", async () => {
    const obj = await getObject(ws.workspace.id, "lead");
    const keyActor: Actor = { workspaceId: ws.workspace.id, userId: null, role: "agent", label: "key", via: "api_key", scope: "own" };
    expect((await listRecords(keyActor, "lead", {})).records).toEqual([]);
    expect((await recordAccess(keyActor, obj)).locked).toEqual([]);
  });
});

describe("F3 locked views", () => {
  let mumbai: string;
  let delhiForNorth: string;

  it("only views.manage_shared holders can assign or lock", async () => {
    const res = await call(viewsPOST, { method: "POST", params: { object: "lead" }, body: { name: "Mine", locked: true, assignedRoleKeys: ["agent"] }, headers: await as(2) });
    expect(res.status).toBe(403);
    await expect(createView(ws.agent1, "lead", { name: "Assign", assignedTeamIds: [teamId] })).rejects.toMatchObject({ code: "forbidden" });
    await expect(createView(ws.manager, "lead", { name: "Bad", locked: true, assignedRoleKeys: ["ghost"] })).rejects.toMatchObject({ code: "validation_failed" });
    await expect(createView(ws.manager, "lead", { name: "Unassigned lock", locked: true })).rejects.toMatchObject({ code: "validation_failed" });
  });

  it("a locked view assigned to a role is a mandatory filter on REST, MCP, search, export and counts", async () => {
    const res = await call(viewsPOST, {
      method: "POST",
      params: { object: "lead" },
      body: { name: "Mumbai only", shared: false, locked: true, assignedRoleKeys: ["agent"], filters: [{ field: "city", op: "eq", value: "Mumbai" }] },
      headers: await as(1),
    });
    expect(res.status).toBe(201);
    mumbai = (res.json!.data as { id: string }).id;

    const agent = await as(2);
    const list = await listVia(agent);
    expect(list.ids).toEqual([rec.a1]);
    expect(list.meta).toMatchObject({ total: 1, locked: [{ id: mumbai, name: "Mumbai only" }] });
    // Caller filters can only narrow, never widen.
    expect((await listVia(agent, `?filters=${encodeURIComponent(JSON.stringify([{ field: "city", op: "eq", value: "Delhi" }]))}`)).ids).toEqual([]);
    expect((await call(recordGET, { params: { object: "lead", id: rec.a1d }, headers: agent })).status).toBe(404);
    expect(ids((await call(searchGET, { path: "/api/v1/search?q=scope", headers: agent })).json!.data as { id: string }[])).toEqual([rec.a1]);
    expect(ids((await mcp(agent, "list_records", { object: "lead" })).body.records)).toEqual([rec.a1]);
    expect((await mcp(agent, "get_record", { object: "lead", id: rec.a1d })).isError).toBe(true);
    await grant("agent", ["records.write", "records.export"], await as(0));
    expect((await exportVia(agent)).ids).toEqual([rec.a1]);
    await grant("agent", ["records.write"], await as(0));

    // Not assigned to managers; the assigned agent sees it in the sidebar listing.
    expect((await listRecords(ws.manager, "lead", {})).meta.locked).toBeUndefined();
    const assigned = await call(assignedViewsGET, { headers: agent });
    expect((assigned.json!.data as { id: string }[]).map((v) => v.id)).toContain(mumbai);
    // The constrained agent can't remove the lock.
    expect((await call(viewDELETE, { method: "DELETE", params: { id: mumbai }, headers: agent })).status).toBe(403);
  });

  it("several locked views OR together (AND with scope); team assignment applies to members", async () => {
    delhiForNorth = (await createView(ws.manager, "lead", { name: "North Delhi", shared: false, locked: true, assignedTeamIds: [teamId], filters: [{ field: "city", op: "eq", value: "Delhi" }] })).id;
    // agent1 (role agent, team North): Mumbai OR Delhi, still own scope only.
    expect((await listVia(await as(2))).ids).toEqual([rec.a1, rec.a1d].sort());
    // agent2 (role agent, no team): Mumbai only, own only.
    expect((await listVia(await as(3))).ids).toEqual([rec.a2]);
    // The team lead (role team_lead, team North): Delhi only within the team scope.
    expect((await listVia({ cookie: leadCookie })).ids).toEqual([rec.a1d]);
  });

  it("unlocking or deleting takes effect immediately; non-locked assigned views don't filter", async () => {
    await deleteView(ws.manager, delhiForNorth);
    await deleteView(ws.manager, mumbai);
    expect((await listVia(await as(2))).ids).toEqual([rec.a1, rec.a1d].sort());
    const plain = await createView(ws.manager, "lead", { name: "Agent picks", shared: false, assignedRoleKeys: ["agent"], filters: [{ field: "city", op: "eq", value: "Delhi" }] });
    expect((await listVia(await as(2))).ids).toEqual([rec.a1, rec.a1d].sort());
    expect((await listVia(await as(2), `?viewId=${plain.id}`)).ids).toEqual([rec.a1d]);
    // Assigned views are visible to the assignees only, not to every user.
    await expect(listRecords(ws.marketing, "lead", { viewId: plain.id })).rejects.toMatchObject({ code: "not_found" });
  });

  it("a locked view whose filter no longer compiles denies instead of opening up", async () => {
    const v = await createView(ws.manager, "lead", { name: "Broken", shared: false, locked: true, assignedRoleKeys: ["finance"], filters: [{ field: "city", op: "eq", value: "Pune" }] });
    const fin = await createUser(ws.admin, { name: "Fin", email: `fin-${ws.workspace.id}@test.dev`, role: "finance", password: "password123" });
    const finActor: Actor = { workspaceId: ws.workspace.id, userId: fin.id, role: "finance", label: "Fin", via: "session" };
    expect((await listRecords(finActor, "lead", {})).records.map((r) => r.id)).toEqual([rec.tl]);
    const { db } = await import("@/server/db/client");
    const { sql } = await import("drizzle-orm");
    const { invalidateLockedViews } = await import("@/server/modules/access/service");
    await db.execute(sql`update views set filters = ${JSON.stringify([{ field: "no_such_field", op: "eq", value: "x" }])}::jsonb where id = ${v.id}`);
    invalidateLockedViews(ws.workspace.id);
    expect((await listRecords(finActor, "lead", {})).records).toEqual([]);
    await deleteView(ws.manager, v.id);
  });

  it("role edits made through the service invalidate the cache too", async () => {
    await updateRole(ws.admin, "finance", { recordScope: "own" });
    expect((await getRoleDef(ws.workspace.id, "finance")).recordScope).toBe("own");
    await updateRole(ws.admin, "finance", { recordScope: "all" });
  });
});

describe("integration points for governance (F4/F5)", () => {
  it("audit.read is admin-only by default and usersWithPermission resolves from roles", async () => {
    const { usersWithPermission } = await import("@/server/modules/roles/service");
    expect(can({ role: "admin" }, "audit.read")).toBe(true);
    expect(can({ role: "manager" }, "audit.read")).toBe(false);
    expect((await usersWithPermission(ws.workspace.id, "audit.read")).map((u) => u.id)).toEqual([ws.admin.userId]);
    expect((await usersWithPermission(ws.workspace.id, "records.export")).map((u) => u.id).sort()).toEqual([ws.admin.userId, ws.manager.userId].sort());
  });

  it("a team-scoped key actor (no user) sees its team's records", async () => {
    const key: Actor = { workspaceId: ws.workspace.id, userId: null, role: "team_lead", label: "key", via: "api_key", scope: "team", teamId };
    expect((await listRecords(key, "lead", {})).records.map((r) => r.id).sort()).toEqual([rec.a1, rec.a1d, rec.tl].sort());
  });
});
