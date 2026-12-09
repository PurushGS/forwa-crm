import { and, eq, inArray, sql } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { POST as hookPOST } from "@/app/api/hooks/[token]/route";
import { PATCH as availabilityPATCH } from "@/app/api/v1/me/availability/route";
import { GET as meGET } from "@/app/api/v1/me/route";
import { POST as activityPOST } from "@/app/api/v1/objects/[object]/records/[id]/activities/route";
import { PATCH as recordPATCH } from "@/app/api/v1/objects/[object]/records/[id]/route";
import { GET as routingGET, PUT as routingPUT } from "@/app/api/v1/objects/[object]/routing/route";
import { db } from "@/server/db/client";
import { activities, notifications, records, users } from "@/server/db/schema";
import { addActivity, listActivities } from "@/server/modules/activities/service";
import { getObject } from "@/server/modules/metadata/service";
import { runImport } from "@/server/modules/imports/service";
import { bulkWrite } from "@/server/modules/records/bulk";
import { createRecord, getRecord } from "@/server/modules/records/service";
import { putRoutingRule, setAvailability, type RoutingRuleInput } from "@/server/modules/routing/service";
import { createTeam } from "@/server/modules/teams/service";
import { createUser } from "@/server/modules/users/service";
import { createInbound } from "@/server/modules/webhooks/inbound";
import { call, csvStream, setupWorkspace, type TestWorkspace } from "./helpers";

let ws: TestWorkspace;
let agents: string[]; // the three team members
let teamId: string;
let token: string;
const agent3 = () => ({ ...ws.agent1, userId: agents[2], label: "agent 3" });

beforeAll(async () => {
  ws = await setupWorkspace();
  const third = await createUser(ws.admin, { name: "agent 3", email: `agent3-${ws.workspace.slug}@test.dev`, role: "agent", password: "password123" });
  agents = [ws.users[2].id, ws.users[3].id, third.id];
  teamId = (await createTeam(ws.admin, { name: "Inbound", memberIds: agents })).id;
  const hook = await createInbound(ws.admin, { name: "Form", objectKey: "lead" });
  token = hook.url.split("/").pop()!;
});

const rule = (patch: Partial<RoutingRuleInput> = {}) => putRoutingRule(ws.admin, "lead", { enabled: true, teamId, ...patch });

beforeEach(async () => {
  await rule();
  await db.update(users).set({ available: true, active: true }).where(inArray(users.id, agents));
});

async function ownersOf(ids: string[]) {
  const rows = await db.select({ ownerId: records.ownerId }).from(records).where(inArray(records.id, ids));
  return rows.map((r) => r.ownerId);
}

const tally = (owners: (string | null)[]) => agents.map((a) => owners.filter((o) => o === a).length);

let seq = 0;
const lead = () => ({ name: `Lead ${++seq}`, email: `lead${seq}-${Date.now()}@x.dev` });

async function createdSince(since: Date) {
  const obj = await getObject(ws.workspace.id, "lead");
  const rows = await db
    .select({ id: records.id, ownerId: records.ownerId, createdAt: records.createdAt })
    .from(records)
    .where(and(eq(records.objectId, obj.id)));
  return rows.filter((r) => r.createdAt >= since);
}

describe("round-robin distribution", () => {
  it("is even across 3 agents for 30 single creates, and logs an 'assigned' activity + notification", async () => {
    const ids: string[] = [];
    for (let i = 0; i < 30; i++) ids.push((await createRecord(ws.admin, "lead", { data: lead() })).id);
    expect(tally(await ownersOf(ids))).toEqual([10, 10, 10]);

    const acts = await listActivities(ws.admin, "lead", ids[0]);
    const assigned = acts.find((a) => a.type === "assigned");
    expect(assigned?.payload).toMatchObject({ reason: "routing", teamId, fallback: false });
    const [n] = await db.select().from(notifications).where(and(eq(notifications.recordId, ids[0]), eq(notifications.type, "record.assigned")));
    expect(n.userId).toBe((await ownersOf([ids[0]]))[0]);
  });

  it("is even for a 30-row bulk import, with one notification per assignee for the batch", async () => {
    const since = new Date();
    const csv = ["name,email", ...Array.from({ length: 30 }, () => Object.values(lead()).join(","))];
    const job = await runImport(ws.admin, "lead", { kind: "csv", body: csvStream(csv) }, { mode: "create" });
    expect(job).toMatchObject({ created: 30, failed: 0 });
    const rows = await createdSince(since);
    expect(tally(rows.map((r) => r.ownerId))).toEqual([10, 10, 10]);

    const notes = await db.select().from(notifications).where(and(inArray(notifications.userId, agents), eq(notifications.type, "record.assigned")));
    const batch = notes.filter((n) => n.createdAt >= since);
    expect(batch).toHaveLength(3);
    expect(batch.every((n) => n.title === "10 new leads assigned to you")).toBe(true);
    const assigned = await db.select().from(activities).where(and(inArray(activities.recordId, rows.map((r) => r.id)), eq(activities.type, "assigned")));
    expect(assigned).toHaveLength(30);
  });

  it("is even for 30 webhook submissions (single and array payloads)", async () => {
    const ids: string[] = [];
    for (let i = 0; i < 15; i++) {
      const res = await call(hookPOST, { method: "POST", body: lead(), params: { token } });
      ids.push((res.json!.data as { recordId: string }).recordId);
    }
    const since = new Date();
    const res = await call(hookPOST, { method: "POST", body: Array.from({ length: 15 }, lead), params: { token } });
    expect(res.status).toBeLessThan(300);
    const arrayRows = await createdSince(since);
    expect(arrayRows).toHaveLength(15);
    expect(tally([...(await ownersOf(ids)), ...arrayRows.map((r) => r.ownerId)])).toEqual([10, 10, 10]);
  });

  it("stays fair under 20 concurrent webhook creates (row-locked cursor)", async () => {
    const res = await Promise.all(Array.from({ length: 20 }, () => call(hookPOST, { method: "POST", body: lead(), params: { token } })));
    expect(res.every((r) => r.status < 300)).toBe(true);
    const counts = tally(await ownersOf(res.map((r) => (r.json!.data as { recordId: string }).recordId)));
    expect(counts.reduce((a, b) => a + b)).toBe(20);
    expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(1);
  });
});

describe("eligibility and fallback", () => {
  it("skips unavailable agents and falls back when nobody is eligible", async () => {
    await setAvailability(agent3(), false);
    const ids: string[] = [];
    for (let i = 0; i < 6; i++) ids.push((await createRecord(ws.admin, "lead", { data: lead() })).id);
    expect(tally(await ownersOf(ids))).toEqual([3, 3, 0]);

    // only_available off: unavailable agents are back in the rotation.
    await rule({ onlyAvailable: false });
    const more: string[] = [];
    for (let i = 0; i < 3; i++) more.push((await createRecord(ws.admin, "lead", { data: lead() })).id);
    expect(tally(await ownersOf(more))).toEqual([1, 1, 1]);

    // Nobody eligible (all unavailable or inactive) → fallback owner.
    await rule({ fallbackOwnerId: ws.users[1].id });
    await db.update(users).set({ available: false }).where(inArray(users.id, agents.slice(0, 2)));
    await db.update(users).set({ active: false }).where(eq(users.id, agents[2]));
    await rule({ onlyAvailable: true, fallbackOwnerId: ws.users[1].id });
    const fb = await createRecord(ws.admin, "lead", { data: lead() });
    expect(fb.ownerId).toBe(ws.users[1].id);
    const act = (await listActivities(ws.admin, "lead", fb.id)).find((a) => a.type === "assigned");
    expect(act?.payload).toMatchObject({ reason: "routing", fallback: true });
  });

  it("never overrides an explicit owner, never routes agents' own creates, and honours sources", async () => {
    const explicit = await createRecord(ws.admin, "lead", { data: lead(), ownerId: ws.users[1].id });
    expect(explicit.ownerId).toBe(ws.users[1].id);
    const none = await createRecord(ws.admin, "lead", { data: lead(), ownerId: null });
    expect(none.ownerId).toBeNull();
    const own = await createRecord(ws.agent1, "lead", { data: lead() });
    expect(own.ownerId).toBe(ws.users[2].id);
    expect((await listActivities(ws.admin, "lead", own.id)).some((a) => a.type === "assigned")).toBe(false);

    const items = [{ data: lead(), ownerId: ws.users[0].id }, { data: lead(), ownerId: null }, { data: lead() }];
    await bulkWrite(ws.admin, "lead", items, { mode: "create", source: "api_key" });
    const rows = await db.select({ name: sql<string>`${records.data}->>'name'`, ownerId: records.ownerId }).from(records).where(and(eq(records.workspaceId, ws.workspace.id), inArray(sql`${records.data}->>'name'`, items.map((i) => i.data.name))));
    const ownerOf = (i: number) => rows.find((r) => r.name === items[i].data.name)?.ownerId;
    expect([ownerOf(0), ownerOf(1)]).toEqual([ws.users[0].id, null]);
    expect(agents).toContain(ownerOf(2));

    // Source not in the rule → default owner (the acting admin).
    await rule({ applyToSources: ["webhook"] });
    expect((await createRecord(ws.admin, "lead", { data: lead() })).ownerId).toBe(ws.users[0].id);
    await rule({ enabled: false });
    expect((await createRecord(ws.admin, "lead", { data: lead() })).ownerId).toBe(ws.users[0].id);
  });
});

describe("first touch / TAT", () => {
  it("sets first_touch_at once on the owner's first outbound activity and always bumps last_activity_at", async () => {
    const rec = await createRecord(ws.admin, "lead", { data: lead(), ownerId: ws.users[2].id });
    const owner = ws.agent1;

    await addActivity(owner, "lead", rec.id, { type: "note", body: "internal" });
    let data = (await getRecord(ws.admin, "lead", rec.id)).data;
    expect(data.first_touch_at).toBeUndefined();
    expect(typeof data.last_activity_at).toBe("string");

    // Someone other than the owner doesn't count as the first response.
    await addActivity(ws.admin, "lead", rec.id, { type: "call", body: "manager call" });
    expect((await getRecord(ws.admin, "lead", rec.id)).data.first_touch_at).toBeUndefined();

    const call1 = await addActivity(owner, "lead", rec.id, { type: "call", body: "first call" });
    data = (await getRecord(ws.admin, "lead", rec.id)).data;
    expect(data.first_touch_at).toBe(call1.createdAt);
    expect(data.first_response_seconds).toBe(Math.round((Date.parse(call1.createdAt) - Date.parse(rec.createdAt)) / 1000));

    await new Promise((r) => setTimeout(r, 20));
    const email = await addActivity(owner, "lead", rec.id, { type: "email", body: "follow up" });
    const after = (await getRecord(ws.admin, "lead", rec.id)).data;
    expect(after.first_touch_at).toBe(call1.createdAt);
    expect(after.first_response_seconds).toBe(data.first_response_seconds);
    expect(after.last_activity_at).toBe(email.createdAt);

    // Bookkeeping doesn't write "updated" audit entries.
    const acts = await listActivities(ws.admin, "lead", rec.id);
    expect(acts.filter((a) => a.type === "updated")).toHaveLength(0);

    // Untouched is a plain filter.
    const { listRecords } = await import("@/server/modules/records/service");
    const untouched = await listRecords(ws.admin, "lead", { filters: [{ field: "first_touch_at", op: "is_empty" }], pageSize: 200 });
    expect(untouched.records.some((r) => r.id === rec.id)).toBe(false);
    expect(untouched.meta.total).toBeGreaterThan(0);
  });

  it("refuses user writes to read-only fields over REST; the activity route sets TAT", async () => {
    const rec = await createRecord(ws.admin, "lead", { data: lead(), ownerId: ws.users[2].id });
    const admin = { cookie: await ws.cookieFor(0) };
    const res = await call(recordPATCH, { method: "PATCH", headers: admin, params: { object: "lead", id: rec.id }, body: { data: { first_touch_at: new Date().toISOString() } } });
    expect(res.status).toBe(422);
    expect(res.json?.error?.message).toContain("read-only");

    const obj = await getObject(ws.workspace.id, "lead");
    expect(obj.fields.find((f) => f.key === "first_touch_at")).toMatchObject({ readOnly: true, isSystem: true, type: "datetime" });

    const agent = { cookie: await ws.cookieFor(2) };
    const logged = await call(activityPOST, { method: "POST", headers: agent, params: { object: "lead", id: rec.id }, body: { type: "whatsapp", body: "Hi!" } });
    expect(logged.status).toBe(201);
    expect((await getRecord(ws.admin, "lead", rec.id)).data.first_touch_at).toBeTruthy();
  });
});

describe("REST", () => {
  it("admin reads and replaces the rule; others are forbidden; bad references are 422", async () => {
    const admin = { cookie: await ws.cookieFor(0) };
    const put = await call(routingPUT, { method: "PUT", headers: admin, params: { object: "lead" }, body: { enabled: true, teamId, applyToSources: ["webhook", "import"], onlyAvailable: false } });
    expect(put.status).toBe(200);
    expect(put.json?.data).toMatchObject({ objectKey: "lead", enabled: true, teamId, fallbackOwnerId: null, applyToSources: ["webhook", "import"], onlyAvailable: false });
    const got = await call(routingGET, { headers: admin, params: { object: "lead" } });
    expect(got.json?.data).toMatchObject({ applyToSources: ["webhook", "import"] });

    const fresh = await call(routingGET, { headers: admin, params: { object: "contact" } });
    expect(fresh.status === 404 || (fresh.json?.data as { enabled: boolean }).enabled === false).toBe(true);

    expect((await call(routingPUT, { method: "PUT", headers: admin, params: { object: "lead" }, body: { enabled: true } })).status).toBe(422);
    expect((await call(routingPUT, { method: "PUT", headers: admin, params: { object: "lead" }, body: { enabled: true, teamId: "00000000-0000-4000-8000-000000000000" } })).status).toBe(422);
    expect((await call(routingPUT, { method: "PUT", headers: admin, params: { object: "lead" }, body: { applyToSources: ["fax"] } })).status).toBe(422);
    const agent = { cookie: await ws.cookieFor(2) };
    expect((await call(routingGET, { headers: agent, params: { object: "lead" } })).status).toBe(403);
  });

  it("an agent checks out and in via PATCH /me/availability; /me reports it", async () => {
    const agent = { cookie: await ws.cookieFor(2) };
    const off = await call(availabilityPATCH, { method: "PATCH", headers: agent, body: { available: false } });
    expect(off.json?.data).toMatchObject({ available: false });
    expect(typeof (off.json?.data as { availableChangedAt: string }).availableChangedAt).toBe("string");
    expect((await call(meGET, { headers: agent })).json?.data).toMatchObject({ user: { available: false } });
    expect((await call(availabilityPATCH, { method: "PATCH", headers: agent, body: { available: "nope" } })).status).toBe(422);
    await call(availabilityPATCH, { method: "PATCH", headers: agent, body: { available: true } });
    expect((await call(meGET, { headers: agent })).json?.data).toMatchObject({ user: { available: true } });
  });
});

describe("cost", () => {
  it("times a 10k-lead import with routing off vs on", async () => {
    const N = 10_000;
    const run = async (tag: string) => {
      const csv = function* () {
        yield "name,email";
        for (let i = 0; i < N; i++) yield `Perf ${tag} ${i},perf-${tag}-${i}@x.dev`;
      };
      const t0 = performance.now();
      const job = await runImport(ws.admin, "lead", { kind: "csv", body: csvStream(csv()) }, { mode: "create" });
      expect(job).toMatchObject({ created: N, failed: 0 });
      return performance.now() - t0;
    };
    // Alternate so table growth doesn't favour either side; report the best of two.
    const times = { off: [] as number[], on: [] as number[] };
    for (const round of [1, 2]) {
      await rule({ enabled: false });
      times.off.push(await run(`off${round}`));
      await rule({ applyToSources: ["import"] });
      times.on.push(await run(`on${round}`));
    }
    // Don't leave 40k rows behind in the shared test database (they skew other files' query plans).
    await db.delete(records).where(and(eq(records.workspaceId, ws.workspace.id), sql`${records.data}->>'name' like 'Perf %'`));
    const off = Math.min(...times.off);
    const on = Math.min(...times.on);
    console.log(`[perf] import ${N} leads (best of 2): routing off ${off.toFixed(0)}ms, on ${on.toFixed(0)}ms (${on >= off ? "+" : ""}${(((on - off) / off) * 100).toFixed(0)}%); runs off=${times.off.map(Math.round)} on=${times.on.map(Math.round)}`);
  }, 240_000);
});
