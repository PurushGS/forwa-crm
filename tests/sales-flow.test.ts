import { sql } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { POST as bulkPOST } from "@/app/api/v1/objects/[object]/records/bulk/route";
import { POST as activityPOST } from "@/app/api/v1/objects/[object]/records/[id]/activities/route";
import { PATCH as recordPATCH } from "@/app/api/v1/objects/[object]/records/[id]/route";
import { GET as listGET } from "@/app/api/v1/objects/[object]/records/route";
import { db } from "@/server/db/client";
import { localDate, resolveTimeZone, startOfLocalDay } from "@/server/lib/tz";
import { addActivity, listActivities } from "@/server/modules/activities/service";
import { getObject, invalidateMetadata } from "@/server/modules/metadata/service";
import { B2C_TEMPLATE } from "@/server/modules/metadata/templates";
import { bulkWrite } from "@/server/modules/records/bulk";
import { createRecord, getRecord, listRecords, updateRecord } from "@/server/modules/records/service";
import { ensureDefaultSchema } from "@/server/modules/setup/default-schema";
import { provisionWorkspace } from "@/server/modules/workspaces/provision";
import { call, setupWorkspace, type TestWorkspace } from "./helpers";

let ws: TestWorkspace;
let seq = 0;
const lead = (data: Record<string, unknown> = {}, actor = ws?.admin) => createRecord(actor, "lead", { data: { name: `Lead ${++seq}`, phone: `+9198${String(10000000 + seq)}`, ...data } });
const err = async (p: Promise<unknown>) => p.then(() => null, (e) => e as { code: string; status: number; message: string; details?: { fields?: Record<string, string> } });

beforeAll(async () => {
  ws = await setupWorkspace();
});

describe("F8 call dispositions", () => {
  it("provisions the sales-flow lead fields with the disposition options", async () => {
    const obj = await getObject(ws.workspace.id, "lead");
    const keys = obj.fields.map((f) => f.key);
    for (const k of ["last_disposition", "last_disposition_at", "next_follow_up_at", "lost_reason", "lost_reason_note", "dnd", "whatsapp_opt_in", "email_opt_out", "consent_updated_at", "consent_source"]) expect(keys).toContain(k);
    expect(keys).not.toContain("follow_up_date");
    const disp = obj.fields.find((f) => f.key === "last_disposition")!;
    expect(disp.config.options?.map((o) => o.label)).toEqual([
      "Connected – interested",
      "Connected – not interested",
      "Call back requested",
      "RNR (ringing, no response)",
      "Busy",
      "Switched off / unreachable",
      "Wrong number",
      "Language barrier",
      "DND requested",
    ]);
    expect(obj.fields.find((f) => f.key === "consent_updated_at")?.config.readOnly).toBe(true);
  });

  it("a call with a disposition updates last_disposition, last_disposition_at and next follow-up, with no 'updated' audit entry", async () => {
    const r = await lead({}, ws.agent1);
    const at = "2027-01-05T11:00:00.000Z";
    const before = Date.now();
    const act = await addActivity(ws.agent1, "lead", r.id, { type: "call", body: "", payload: { disposition: "Busy", durationSec: 12, subDisposition: "cut the call", notes: "Try evening", nextFollowUpAt: at } });
    expect(act.payload).toMatchObject({ disposition: "busy", dispositionLabel: "Busy", durationSec: 12, nextFollowUpAt: at });
    expect(act.body).toBe("Try evening");
    const after = await getRecord(ws.agent1, "lead", r.id);
    expect(after.data.last_disposition).toBe("busy");
    expect(after.data.next_follow_up_at).toBe(at);
    expect(new Date(String(after.data.last_disposition_at)).getTime()).toBeGreaterThanOrEqual(before - 1000);
    const types = (await listActivities(ws.agent1, "lead", r.id)).map((a) => a.type);
    expect(types).toEqual(["call", "created"]);
  });

  it("rejects unknown dispositions with a field error", async () => {
    const r = await lead();
    const e = await err(addActivity(ws.admin, "lead", r.id, { type: "call", payload: { disposition: "maybe" } }));
    expect(e?.status).toBe(422);
    expect(e?.details?.fields?.disposition).toMatch(/must be one of/);
  });

  it("'Call back requested' without a follow-up date is 422 over REST; with one it works", async () => {
    const r = await lead();
    const path = `/api/v1/objects/lead/records/${r.id}/activities`;
    const headers = { cookie: await ws.cookieFor(0) };
    const bad = await call(activityPOST, { method: "POST", path, params: { object: "lead", id: r.id }, headers, body: { type: "call", payload: { disposition: "call_back_requested" } } });
    expect(bad.status).toBe(422);
    expect((bad.json?.error?.details as { fields: Record<string, string> }).fields.nextFollowUpAt).toBeTruthy();
    expect((await getRecord(ws.admin, "lead", r.id)).data.last_disposition).toBeUndefined();

    const ok = await call(activityPOST, { method: "POST", path, params: { object: "lead", id: r.id }, headers, body: { type: "call", payload: { disposition: "call_back_requested", nextFollowUpAt: "2027-02-01T10:30:00+05:30" } } });
    expect(ok.status).toBe(201);
    const rec = await getRecord(ws.admin, "lead", r.id);
    expect(rec.data).toMatchObject({ last_disposition: "call_back_requested", next_follow_up_at: "2027-02-01T05:00:00.000Z" });
  });

  it("'DND requested' switches the lead to DND and stamps consent", async () => {
    const r = await lead();
    await addActivity(ws.admin, "lead", r.id, { type: "call", payload: { disposition: "dnd_requested" } });
    const rec = await getRecord(ws.admin, "lead", r.id);
    expect(rec.data).toMatchObject({ dnd: true, consent_source: "call disposition", last_disposition: "dnd_requested" });
    expect(rec.data.consent_updated_at).toBeTruthy();
  });

  it("calls without a disposition still work (back-compat)", async () => {
    const r = await lead();
    const act = await addActivity(ws.admin, "lead", r.id, { type: "call", body: "quick chat" });
    expect(act.type).toBe("call");
    expect((await getRecord(ws.admin, "lead", r.id)).data.last_disposition).toBeUndefined();
  });
});

describe("F9 follow-ups: due_today / overdue in IST", () => {
  it("computes local day bounds across the UTC midnight boundary", () => {
    // 00:30 IST on 11 Dec is still 10 Dec in UTC.
    const now = new Date("2026-12-10T19:00:00.000Z");
    expect(localDate("Asia/Kolkata", now)).toBe("2026-12-11");
    expect(localDate("UTC", now)).toBe("2026-12-10");
    expect(startOfLocalDay("Asia/Kolkata", now).toISOString()).toBe("2026-12-10T18:30:00.000Z");
    expect(startOfLocalDay("Asia/Kolkata", now, 1).toISOString()).toBe("2026-12-11T18:30:00.000Z");
    // DST zone: New York midnight on the day clocks go back (2026-11-01) is still 04:00Z.
    expect(startOfLocalDay("America/New_York", new Date("2026-11-01T15:00:00Z")).toISOString()).toBe("2026-11-01T04:00:00.000Z");
    expect(() => resolveTimeZone("Mars/Base")).toThrow(/time zone/);
    expect(resolveTimeZone(undefined)).toBe("Asia/Kolkata");
  });

  it("filters due today and overdue in IST with a pinned clock", async () => {
    const tag = `fu${Date.now()}`;
    const make = (name: string, at: string | null) => lead({ name: `${tag} ${name}`, next_follow_up_at: at });
    // now = 00:30 IST, 11 Dec (19:00Z, 10 Dec).
    const now = new Date("2026-12-10T19:00:00.000Z");
    await make("late-last-night", "2026-12-10T18:00:00.000Z"); // 23:30 IST 10 Dec: overdue, though "today" in UTC
    await make("this-afternoon", "2026-12-11T10:00:00.000Z"); // 15:30 IST 11 Dec: due today, though "tomorrow" in UTC
    await make("last-minute", "2026-12-11T18:29:00.000Z"); // 23:59 IST: still today
    await make("tomorrow", "2026-12-11T18:31:00.000Z"); // 00:01 IST 12 Dec: neither
    await make("none", null);
    const names = async (op: string, tz?: string) =>
      (await listRecords(ws.admin, "lead", { q: tag, filters: [{ field: "next_follow_up_at", op }], now, tz, sort: { field: "next_follow_up_at", dir: "asc" } })).records.map((r) => String(r.data.name).replace(`${tag} `, ""));
    expect(await names("overdue")).toEqual(["late-last-night"]);
    expect(await names("due_today")).toEqual(["this-afternoon", "last-minute"]);
    // The same instant in UTC: 19:00 on 10 Dec, so today ends at midnight UTC.
    expect(await names("due_today", "UTC")).toEqual([]);
    expect(await names("is_empty")).toEqual(["none"]);
  });

  it("REST: tz param, valueless ops, 422 on unknown zones and 400 on non-date fields", async () => {
    const headers = { cookie: await ws.cookieFor(0) };
    const soon = new Date(Date.now() + 60_000).toISOString();
    const r = await lead({ next_follow_up_at: soon });
    const get = (qs: string) => call(listGET, { path: `/api/v1/objects/lead/records?${qs}`, params: { object: "lead" }, headers });
    const filters = (op: string, field = "next_follow_up_at") => encodeURIComponent(JSON.stringify([{ field, op }]));
    // "Soon" is due today unless the IST day ends within the minute; either way it's never overdue.
    const due = await get(`filters=${filters("due_today")}&tz=Asia/Kolkata&pageSize=200`);
    expect(due.status).toBe(200);
    const overdue = await get(`filters=${filters("overdue")}&pageSize=200`);
    expect((overdue.json!.data as { id: string }[]).some((x) => x.id === r.id)).toBe(false);
    expect((await get(`filters=${filters("due_today")}&tz=Nowhere/Land`)).status).toBe(422);
    expect((await get(`filters=${filters("overdue", "city")}`)).status).toBe(400);
  });
});

describe("F10 lost reason", () => {
  it("rejects a move into Lost without a reason (422, field lost_reason), and accepts it with one", async () => {
    const r = await lead({ stage: "contacted" });
    const e = await err(updateRecord(ws.admin, "lead", r.id, { data: { stage: "lost" } }));
    expect(e?.status).toBe(422);
    expect(e?.details?.fields?.lost_reason).toBeTruthy();
    expect((await getRecord(ws.admin, "lead", r.id)).data.stage).toBe("contacted");

    const ok = await updateRecord(ws.admin, "lead", r.id, { data: { stage: "lost", lost_reason: "Price", lost_reason_note: "Wanted EMI" } });
    expect(ok.data).toMatchObject({ stage: "lost", lost_reason: "price" });
    // Already lost with a reason: other edits are fine, clearing the reason is not.
    await updateRecord(ws.admin, "lead", r.id, { data: { city: "Pune" } });
    expect((await err(updateRecord(ws.admin, "lead", r.id, { data: { lost_reason: null } })))?.status).toBe(422);
  });

  it("uses a reason already on the record and applies to creates", async () => {
    const r = await lead({ stage: "new", lost_reason: "timing" });
    expect((await updateRecord(ws.admin, "lead", r.id, { data: { stage: "lost" } })).data.stage).toBe("lost");
    expect((await err(lead({ stage: "lost" })))?.status).toBe(422);
    expect((await lead({ stage: "lost", lost_reason: "duplicate" })).data.stage).toBe("lost");
  });

  it("REST PATCH and bulk: rows without a reason fail individually", async () => {
    const r = await lead({ stage: "qualified" });
    const headers = { cookie: await ws.cookieFor(0) };
    const patch = await call(recordPATCH, { method: "PATCH", path: `/api/v1/objects/lead/records/${r.id}`, params: { object: "lead", id: r.id }, headers, body: { data: { stage: "lost" } } });
    expect(patch.status).toBe(422);
    expect((patch.json?.error?.details as { fields: Record<string, string> }).fields.lost_reason).toBeTruthy();

    const existing = await lead({ stage: "new", email: `bulk-lost-${seq}@x.dev` });
    const res = await call(bulkPOST, {
      method: "POST",
      path: "/api/v1/objects/lead/records/bulk",
      params: { object: "lead" },
      headers,
      body: {
        mode: "upsert",
        records: [
          { data: { name: "Bulk A", email: `bulk-a-${seq}@x.dev`, stage: "lost" } },
          { data: { name: "Bulk B", email: `bulk-b-${seq}@x.dev`, stage: "lost", lost_reason: "price" } },
          { data: { email: existing.data.email, stage: "lost" } },
          { data: { name: "Bulk D", email: `bulk-d-${seq}@x.dev`, stage: "new" } },
        ],
      },
    });
    expect(res.status).toBe(200);
    const out = res.json!.data as { created: number; updated: number; failed: number; errors: { index: number; error: string }[] };
    expect(out).toMatchObject({ created: 2, updated: 0, failed: 2 });
    expect(out.errors.map((x) => x.index)).toEqual([0, 2]);
    expect(out.errors[0].error).toMatch(/lost reason/i);
    expect((await getRecord(ws.admin, "lead", existing.id)).data.stage).toBe("new");
  });
});

describe("F11 consent and DND", () => {
  it("auto-sets consent_updated_at and consent_source when consent changes, and keeps it read-only", async () => {
    const r = await lead({ consent_updated_at: "2020-01-01T00:00:00.000Z" });
    expect(r.data.consent_updated_at).toBeUndefined();

    const t0 = Date.now();
    const opted = await updateRecord(ws.admin, "lead", r.id, { data: { whatsapp_opt_in: true } });
    const stamp = String(opted.data.consent_updated_at);
    expect(new Date(stamp).getTime()).toBeGreaterThanOrEqual(t0 - 1000);
    expect(opted.data.consent_source).toBe("app");

    // Unrelated edits and direct writes don't move it.
    const same = await updateRecord(ws.admin, "lead", r.id, { data: { city: "Delhi", consent_updated_at: "2020-01-01T00:00:00.000Z" } });
    expect(same.data.consent_updated_at).toBe(stamp);

    const dnd = await updateRecord(ws.admin, "lead", r.id, { data: { dnd: true, consent_source: "IVR opt-out" } });
    expect(dnd.data.consent_source).toBe("IVR opt-out");
    expect(dnd.data.consent_updated_at).not.toBe("2020-01-01T00:00:00.000Z");

    const created = await lead({ email_opt_out: true });
    expect(created.data.consent_updated_at).toBeTruthy();
    const imported = await bulkWrite(ws.admin, "lead", [{ data: { name: "Imp", email: `imp-${seq}@x.dev`, dnd: "yes" } }], { mode: "upsert", source: "import:csv" });
    expect(imported.created).toBe(1);
    const [row] = (await listRecords(ws.admin, "lead", { q: `imp-${seq}@x.dev` })).records;
    expect(row.data).toMatchObject({ dnd: true, consent_source: "import:csv" });
    expect(row.data.consent_updated_at).toBeTruthy();
  });

  it("blocks WhatsApp on a DND lead unless a manager+ overrides", async () => {
    const r = await lead({ dnd: true }, ws.agent1);
    const path = `/api/v1/objects/lead/records/${r.id}/activities`;
    const post = async (userIndex: number, body: unknown) => call(activityPOST, { method: "POST", path, params: { object: "lead", id: r.id }, headers: { cookie: await ws.cookieFor(userIndex) }, body });

    const blocked = await post(2, { type: "whatsapp", body: "Hi" });
    expect(blocked.status).toBe(422);
    expect((blocked.json?.error?.details as { fields: Record<string, string> }).fields.dnd).toBeTruthy();
    expect((await post(2, { type: "whatsapp", body: "Hi", override: true })).status).toBe(403);
    expect((await post(1, { type: "whatsapp", body: "Hi" })).status).toBe(422);

    const ok = await post(1, { type: "whatsapp", body: "Service update", override: true });
    expect(ok.status).toBe(201);
    expect((ok.json!.data as { payload: Record<string, unknown> }).payload.dndOverride).toBe(true);
    // Calls and notes are not blocked; the UI warns instead.
    expect((await post(2, { type: "call", payload: { disposition: "rnr" } })).status).toBe(201);
    // Not on DND: WhatsApp goes through.
    const other = await lead({}, ws.agent1);
    expect((await addActivity(ws.agent1, "lead", other.id, { type: "whatsapp", body: "Hi" })).type).toBe("whatsapp");
  });
});

describe("F9 upgrade: follow_up_date → next_follow_up_at", () => {
  it("copies old dates as 10:00 IST, keeps the old data, deprecates the field, and is idempotent", async () => {
    const legacyTemplate = B2C_TEMPLATE.map((o) => (o.key === "lead" ? { ...o, fields: [...(o.fields ?? []), { key: "follow_up_date", label: "Follow-up Date", type: "date" as const }] } : o));
    const tag = Math.random().toString(36).slice(2, 8);
    const { workspace, users } = await provisionWorkspace({ name: `Legacy ${tag}`, slug: `legacy-${tag}`, users: [{ name: "A", email: `a-${tag}@t.dev`, role: "admin", password: "password123" }], template: legacyTemplate });
    const admin = { workspaceId: workspace.id, userId: users[0].id, role: "admin" as const, label: "A", via: "session" as const };
    // Provisioning already ran the step on an empty workspace; simulate an older workspace with data.
    await db.execute(sql`update fields set config = config - 'deprecated', show_in_table = true, label = 'Follow-up Date' where workspace_id = ${workspace.id} and key = 'follow_up_date'`);
    invalidateMetadata(workspace.id);
    const a = await createRecord(admin, "lead", { data: { name: "Old A" } });
    const b = await createRecord(admin, "lead", { data: { name: "Old B", next_follow_up_at: "2027-03-01T09:00:00.000Z" } });
    await db.execute(sql`update records set data = data || '{"follow_up_date":"2026-12-11"}'::jsonb where id in (${a.id}, ${b.id})`);

    const report = await ensureDefaultSchema(workspace.id);
    expect(report.steps).toContain("sales_flow.migrate_follow_up_date");
    expect((await getRecord(admin, "lead", a.id)).data).toMatchObject({ follow_up_date: "2026-12-11", next_follow_up_at: "2026-12-11T04:30:00.000Z" });
    expect((await getRecord(admin, "lead", b.id)).data.next_follow_up_at).toBe("2027-03-01T09:00:00.000Z");
    const old = (await getObject(workspace.id, "lead")).fields.find((f) => f.key === "follow_up_date")!;
    expect(old).toMatchObject({ showInTable: false, label: "Follow-up Date (old)", config: { deprecated: true } });

    await ensureDefaultSchema(workspace.id);
    expect((await getObject(workspace.id, "lead")).fields.find((f) => f.key === "follow_up_date")?.label).toBe("Follow-up Date (old)");

    // Integrations still sending follow_up_date keep filling next_follow_up_at.
    const c = await createRecord(admin, "lead", { data: { name: "Old C", follow_up_date: "2027-01-02" } });
    expect(c.data.next_follow_up_at).toBe("2027-01-02T04:30:00.000Z");
  });
});
