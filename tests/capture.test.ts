import { and, eq, sql, TransactionRollbackError } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { POST as hookPOST } from "@/app/api/hooks/[token]/route";
import { POST as bulkPOST } from "@/app/api/v1/objects/[object]/records/bulk/route";
import { PATCH as recordPATCH } from "@/app/api/v1/objects/[object]/records/[id]/route";
import { PUT as recordsPUT, GET as recordsGET } from "@/app/api/v1/objects/[object]/records/route";
import { GET as searchGET } from "@/app/api/v1/search/route";
import { db } from "@/server/db/client";
import { buildOpenApi } from "@/server/http/openapi";
import { notifications, records, webhookDeliveries } from "@/server/db/schema";
import { listActivities } from "@/server/modules/activities/service";
import { normalizeAttributionInput } from "@/server/modules/capture/attribution";
import { ordinal } from "@/server/modules/capture/record-hooks";
import { backfillSearchDigits } from "@/server/modules/capture/setup";
import { runImport } from "@/server/modules/imports/service";
import { getObject, listObjects } from "@/server/modules/metadata/service";
import { bulkWrite } from "@/server/modules/records/bulk";
import { buildWhere, phoneSearchDigits } from "@/server/modules/records/filters";
import { createRecord, getRecord, listRecords, updateRecord, upsertRecord } from "@/server/modules/records/service";
import { buildSearchDigits } from "@/server/modules/records/values";
import { searchRecords } from "@/server/modules/search/service";
import { createInbound } from "@/server/modules/webhooks/inbound";
import { createOutbound, deleteOutbound } from "@/server/modules/webhooks/outbound";
import { call, csvStream, setupWorkspace, type TestWorkspace } from "./helpers";

let ws: TestWorkspace;
let subId: string;
beforeAll(async () => {
  ws = await setupWorkspace();
  subId = (await createOutbound(ws.admin, { name: "Re-enquiries", url: "http://127.0.0.1:9/hook", events: ["record.re_enquired"], objectKeys: ["lead"] })).id;
});
// The dispatcher claims due deliveries from every workspace; don't leave undeliverable ones for other test files.
const dropSubscription = async () => {
  if (!subId) return;
  await db.delete(webhookDeliveries).where(eq(webhookDeliveries.subscriptionId, subId));
  await deleteOutbound(ws.admin, subId);
  subId = "";
};
afterAll(dropSubscription);

const inbox = (userIndex: number) =>
  db
    .select()
    .from(notifications)
    .where(and(eq(notifications.userId, ws.users[userIndex].id), eq(notifications.type, "record.re_enquiry")))
    .orderBy(notifications.createdAt);
const reEnquiries = async (id: string) => (await listActivities(ws.admin, "lead", id)).filter((a) => a.type === "re_enquiry");
const reEnquiredEvents = async () => (await db.select().from(webhookDeliveries).where(eq(webhookDeliveries.subscriptionId, subId))).map((d) => d.payload as { type: string; data: { recordId: string; enquiryCount: number } });

describe("F12 attribution input normalizer", () => {
  it("maps snake, camelCase and nested utm aliases onto last_* and the legacy fields", async () => {
    const lead = await getObject(ws.workspace.id, "lead");
    expect(normalizeAttributionInput(lead, { name: "A", utmSource: "google", utmMedium: "cpc", utm: { campaign: "diwali", term: "mba" }, landingPage: "https://x.dev/a" })).toEqual({
      name: "A",
      last_utm_source: "google",
      utm_source: "google",
      last_utm_medium: "cpc",
      last_utm_campaign: "diwali",
      utm_campaign: "diwali",
      last_utm_term: "mba",
      last_landing_page: "https://x.dev/a",
    });
    expect(normalizeAttributionInput(lead, { utm_source: "fb", utm_content: "reel", landing_page: "/lp" })).toEqual({ utm_source: "fb", last_utm_source: "fb", last_utm_content: "reel", last_landing_page: "/lp" });
    // An explicit last_* wins over an alias; normalizing twice changes nothing.
    const once = normalizeAttributionInput(lead, { utm_source: "fb", last_utm_source: "manual" });
    expect(once).toEqual({ utm_source: "fb", last_utm_source: "manual" });
    expect(normalizeAttributionInput(lead, once)).toEqual(once);
    // Other objects are untouched by the hook (no attribution fields).
    const cohort = await getObject(ws.workspace.id, "cohort");
    expect(normalizeAttributionInput(cohort, { utmSource: "x" })).toEqual({ utmSource: "x" });
  });

  it("REST accepts camelCase and nested aliases (no 422 for unknown keys)", async () => {
    const res = await call(recordsPUT, {
      method: "PUT",
      params: { object: "lead" },
      headers: { cookie: await ws.cookieFor(0) },
      body: { data: { name: "Camel Case", email: "camel@x.dev", utmSource: "google", utm: { medium: "cpc" } } },
    });
    expect(res.status).toBe(201);
    expect((res.json!.data as { data: Record<string, unknown> }).data).toMatchObject({
      utm_source: "google",
      first_utm_source: "google",
      last_utm_source: "google",
      first_utm_medium: "cpc",
      last_utm_medium: "cpc",
      first_touch_source: "app",
      enquiry_count: 1,
    });
  });
});

describe("F12 first touch is never overwritten, last touch always updates", () => {
  it("across webhook, upserts, explicit first_* and agent/manager PATCH", async () => {
    const hook = await createInbound(ws.admin, { name: "Webinar form", objectKey: "lead" });
    const token = hook.url.split("/").pop()!;
    const first = await call(hookPOST, { method: "POST", params: { token }, body: { name: "Asha Rao", email: "asha@x.dev", utm_source: "google", utm_medium: "cpc", landing_page: "https://x.dev/one" } });
    const id = (first.json!.data as { recordId: string }).recordId;
    expect((await getRecord(ws.admin, "lead", id)).data).toMatchObject({
      first_utm_source: "google",
      last_utm_source: "google",
      first_utm_medium: "cpc",
      first_landing_page: "https://x.dev/one",
      first_touch_source: "Webinar form",
      last_touch_source: "Webinar form",
    });

    // Second touch, with a client trying to rewrite first_* explicitly.
    await call(hookPOST, { method: "POST", params: { token }, body: { email: "asha@x.dev", utmSource: "facebook", utm: { medium: "social" }, first_utm_source: "hacked" } });
    await upsertRecord(ws.admin, "lead", { data: { email: "asha@x.dev", utm_campaign: "diwali", first_utm_medium: "hacked" } }, { source: "api_key" });
    let r = await getRecord(ws.admin, "lead", id);
    expect(r.data).toMatchObject({ first_utm_source: "google", first_utm_medium: "cpc", first_landing_page: "https://x.dev/one", last_utm_source: "facebook", utm_source: "facebook", last_utm_medium: "social" });
    // first_utm_campaign was empty, so the first campaign seen fills it; later ones only move last_*.
    expect(r.data).toMatchObject({ first_utm_campaign: "diwali", last_utm_campaign: "diwali", last_touch_source: "api", first_touch_source: "Webinar form" });

    // An agent PATCH cannot change first_*; a manager PATCH can.
    const owned = await updateRecord(ws.admin, "lead", id, { ownerId: ws.users[2].id });
    expect(owned.ownerId).toBe(ws.users[2].id);
    const agentPatch = await call(recordPATCH, { method: "PATCH", params: { object: "lead", id }, headers: { cookie: await ws.cookieFor(2) }, body: { data: { first_utm_source: "agent-edit", utm_source: "newsletter" } } });
    expect(agentPatch.status).toBe(200);
    r = await getRecord(ws.admin, "lead", id);
    expect(r.data).toMatchObject({ first_utm_source: "google", last_utm_source: "newsletter" });
    await updateRecord(ws.manager, "lead", id, { data: { first_utm_source: "corrected" } });
    expect((await getRecord(ws.admin, "lead", id)).data.first_utm_source).toBe("corrected");
    // A manager's upsert is still a capture, not a correction.
    await upsertRecord(ws.manager, "lead", { data: { email: "asha@x.dev", first_utm_source: "again" } }, { source: "api_key" });
    expect((await getRecord(ws.admin, "lead", id)).data.first_utm_source).toBe("corrected");
  });

  it("older leads take their legacy utm_source as the first touch", async () => {
    const lead = await createRecord(ws.admin, "lead", { data: { name: "Legacy", email: "legacy@x.dev" } });
    // Simulate a pre-F12 row: only the legacy field is set.
    await db.update(records).set({ data: { name: "Legacy", email: "legacy@x.dev", utm_source: "newsletter" } }).where(eq(records.id, lead.id));
    await upsertRecord(ws.admin, "lead", { data: { email: "legacy@x.dev", utm_source: "google" } }, { source: "api_key" });
    expect((await getRecord(ws.admin, "lead", lead.id)).data).toMatchObject({ first_utm_source: "newsletter", last_utm_source: "google", utm_source: "google", enquiry_count: 2 });
  });
});

describe("F13 re-enquiry", () => {
  it("webhook: increments, logs, notifies the owner and emits record.re_enquired", async () => {
    const lead = await createRecord(ws.admin, "lead", { data: { name: "Priya Sharma", email: "priya@x.dev" }, ownerId: ws.users[2].id });
    expect(lead.data).toMatchObject({ enquiry_count: 1 });
    const hook = await createInbound(ws.admin, { name: "Landing page", objectKey: "lead" });
    const token = hook.url.split("/").pop()!;
    const before = lead.data.last_enquiry_at as string;

    const res = await call(hookPOST, { method: "POST", params: { token }, body: { email: "priya@x.dev", utm_source: "webinar", utm_campaign: "nov" } });
    expect(res.json?.data).toMatchObject({ recordId: lead.id, created: false });
    const after = await getRecord(ws.admin, "lead", lead.id);
    expect(after.data.enquiry_count).toBe(2);
    expect(Date.parse(after.data.last_enquiry_at as string)).toBeGreaterThan(Date.parse(before));

    const [act] = await reEnquiries(lead.id);
    expect(act).toMatchObject({ actorLabel: "Webhook: Landing page", payload: { source: "webhook", via: "webinar", enquiryCount: 2, utm: { utm_source: "webinar", utm_campaign: "nov" } } });
    expect((await inbox(2)).map((n) => n.title)).toContain("Priya Sharma enquired again via webinar (2nd time)");
    expect((await reEnquiredEvents()).find((e) => e.data.recordId === lead.id)).toMatchObject({ type: "record.re_enquired", data: { enquiryCount: 2 } });

    // REST PUT is the third enquiry.
    const put = await call(recordsPUT, { method: "PUT", params: { object: "lead" }, headers: { cookie: await ws.cookieFor(0) }, body: { data: { email: "priya@x.dev", utm_source: "webinar" } } });
    expect(put.status).toBe(200);
    expect((put.json!.data as { data: Record<string, unknown> }).data.enquiry_count).toBe(3);
    expect((await inbox(2)).map((n) => n.title)).toContain("Priya Sharma enquired again via webinar (3rd time)");
    expect(await reEnquiries(lead.id)).toHaveLength(2);
    expect((await reEnquiredEvents()).filter((e) => e.data.recordId === lead.id).map((e) => e.data.enquiryCount).sort()).toEqual([2, 3]);
  });

  it("a normal PATCH never counts and enquiry_count is read-only", async () => {
    const lead = await createRecord(ws.admin, "lead", { data: { name: "Patchy", email: "patchy@x.dev", enquiry_count: 9 } });
    expect(lead.data.enquiry_count).toBe(1);
    const res = await call(recordPATCH, { method: "PATCH", params: { object: "lead", id: lead.id }, headers: { cookie: await ws.cookieFor(0) }, body: { data: { city: "Pune", enquiry_count: 50, last_enquiry_at: "2020-01-01T00:00:00Z" } } });
    expect(res.status).toBe(200);
    const r = await getRecord(ws.admin, "lead", lead.id);
    expect(r.data).toMatchObject({ city: "Pune", enquiry_count: 1, last_enquiry_at: lead.data.last_enquiry_at });
    expect(await reEnquiries(lead.id)).toEqual([]);
    // Seed upserts are not enquiries either.
    await bulkWrite(ws.admin, "lead", [{ data: { email: "patchy@x.dev", city: "Goa" } }], { mode: "upsert", source: "seed" });
    expect((await getRecord(ws.admin, "lead", lead.id)).data.enquiry_count).toBe(1);
  });

  it("bulk upsert: every match counts once, one aggregated notification per owner per batch", async () => {
    const mk = (name: string, email: string, owner: number) => createRecord(ws.admin, "lead", { data: { name, email }, ownerId: ws.users[owner].id });
    const a = [await mk("Bulk A1", "ba1@x.dev", 3), await mk("Bulk A2", "ba2@x.dev", 3), await mk("Bulk A3", "ba3@x.dev", 3)];
    const b = await mk("Bulk B1", "bb1@x.dev", 1);
    const before3 = (await inbox(3)).length;
    const before1 = (await inbox(1)).length;

    const res = await call(bulkPOST, {
      method: "POST",
      params: { object: "lead" },
      headers: { cookie: await ws.cookieFor(0) },
      body: {
        mode: "upsert",
        records: [
          { data: { email: "ba1@x.dev", utmSource: "meta" } },
          { data: { email: "ba2@x.dev", utm_source: "meta" } },
          { data: { email: "ba3@x.dev", utm: { source: "meta" } } },
          { data: { email: "bb1@x.dev", utm_source: "google" } },
          { data: { name: "Bulk New", email: "bnew@x.dev" } },
        ],
      },
    });
    expect(res.json?.data).toMatchObject({ created: 1, updated: 4, failed: 0 });
    for (const r of [...a, b]) expect((await getRecord(ws.admin, "lead", r.id)).data).toMatchObject({ enquiry_count: 2 });
    const [newLead] = (await listRecords(ws.admin, "lead", { q: "bnew@x.dev" })).records;
    expect(newLead.data.enquiry_count).toBe(1);
    expect(await reEnquiries(newLead.id)).toEqual([]);
    expect(await reEnquiries(a[0].id)).toHaveLength(1);

    const n3 = (await inbox(3)).slice(before3);
    expect(n3).toHaveLength(1);
    expect(n3[0]).toMatchObject({ title: "3 leads enquired again via meta", recordId: null });
    expect(n3[0].body).toContain("Bulk A1 (2nd)");
    const n1 = (await inbox(1)).slice(before1);
    expect(n1.map((n) => n.title)).toEqual(["Bulk B1 enquired again via google (2nd time)"]);
    expect((await reEnquiredEvents()).filter((e) => [...a, b].some((r) => r.id === e.data.recordId))).toHaveLength(4);
    await dropSubscription();
  });

  it("CSV re-import: counts every row again with one notification per owner per batch", async () => {
    const rows = Array.from({ length: 30 }, (_, i) => `Import ${i},imp${i}@x.dev,csv_${i % 3}`);
    const csv = () => csvStream(["name,email,utm_source", ...rows]);
    const opts = { mode: "upsert" as const, mapping: { name: "name", email: "email", utm_source: "utm_source" } };
    const first = await runImport(ws.manager, "lead", { kind: "csv", fileName: "a.csv", body: csv() }, opts);
    expect(first).toMatchObject({ created: 30, failed: 0 });
    // Hand every imported lead to agent 3 so the re-import notifies one owner.
    await db.execute(sql`update records set owner_id = ${ws.users[3].id} where workspace_id = ${ws.workspace.id} and data->>'email' like 'imp%'`);
    const before = (await inbox(3)).length;
    const again = await runImport(ws.manager, "lead", { kind: "csv", fileName: "a.csv", body: csv() }, opts);
    expect(again).toMatchObject({ updated: 30, failed: 0 });
    const [one] = (await listRecords(ws.admin, "lead", { q: "imp7@x.dev" })).records;
    expect(one.data).toMatchObject({ enquiry_count: 2, first_utm_source: "csv_1", first_touch_source: "csv import" });
    const fresh = (await inbox(3)).slice(before);
    expect(fresh).toHaveLength(1);
    expect(fresh[0].title).toBe("30 leads enquired again via 3 sources");
    expect(fresh[0].body).toMatch(/and 25 more$/);
  });

  it("record.re_enquired is documented in OpenAPI and subscribable", async () => {
    const doc = buildOpenApi(await listObjects(ws.workspace.id), "http://localhost") as { webhooks: Record<string, unknown> };
    expect(doc.webhooks).toHaveProperty("record.re_enquired");
    await expect(createOutbound(ws.admin, { name: "Bad", url: "http://127.0.0.1:9/x", events: ["record.re_enquiry" as never] })).rejects.toMatchObject({ name: "ZodError" });
  });

  it("ordinals", () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 101, 111].map(ordinal)).toEqual(["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd", "101st", "111th"]);
  });
});

describe("F14 phone search in any format", () => {
  let id: string;
  beforeAll(async () => {
    id = (await createRecord(ws.admin, "lead", { data: { name: "Phone Person", phone: "+91 98765 43210" } })).id;
    await createRecord(ws.admin, "lead", { data: { name: "Other Phone", phone: "9123456780" } });
  });

  it.each(["9876543210", "+91 98765 43210", "91-9876543210", "098765-43210", "+919876543210", "543210", "6543210", "(+91) 98765-43210"])("%s finds the lead", async (q) => {
    expect((await listRecords(ws.admin, "lead", { q })).records.map((r) => r.id)).toEqual([id]);
    expect((await searchRecords(ws.admin, q)).map((h) => h.id)).toEqual([id]);
  });

  it("REST /search and the list q both find it", async () => {
    const cookie = await ws.cookieFor(0);
    const s = await call(searchGET, { path: `/api/v1/search?q=${encodeURIComponent("098765-43210")}`, headers: { cookie } });
    expect((s.json!.data as { id: string }[]).map((h) => h.id)).toEqual([id]);
    const l = await call(recordsGET, { path: `/api/v1/objects/lead/records?q=${encodeURIComponent("+91 98765 43210")}`, params: { object: "lead" }, headers: { cookie } });
    expect((l.json!.data as { id: string }[]).map((r) => r.id)).toEqual([id]);
  });

  it("name and email search are unchanged; short or wordy digit queries stay text search", async () => {
    expect((await listRecords(ws.admin, "lead", { q: "phone person" })).records.map((r) => r.id)).toEqual([id]);
    expect(phoneSearchDigits("98765")).toBeNull();
    expect(phoneSearchDigits("room 987654")).toBeNull();
    expect(phoneSearchDigits("+91 98765 43210")).toBe("9876543210");
    expect(phoneSearchDigits("0091 98765 43210")).toBe("9876543210");
    // A 5-digit run still matches as a substring of the stored E.164 text.
    expect((await listRecords(ws.admin, "lead", { q: "98765" })).records.map((r) => r.id)).toEqual([id]);
  });

  it("search_digits holds every phone's digits", async () => {
    const lead = await getObject(ws.workspace.id, "lead");
    expect(buildSearchDigits(lead, { phone: "+919876543210" })).toBe("919876543210;");
    expect(buildSearchDigits(lead, { name: "No phone" })).toBeNull();
    const [row] = await db.select({ d: records.searchDigits }).from(records).where(eq(records.id, id));
    expect(row.d).toBe("919876543210;");
  });

  it("EXPLAIN uses records_search_digits_trgm", async () => {
    const lead = await getObject(ws.workspace.id, "lead");
    let plan = "";
    await db
      .transaction(async (tx) => {
        // Same approach as query.test.ts: no seq scans, and the btree indexes that could serve a
        // tiny test table by workspace/object alone are dropped inside this rolled-back transaction.
        await tx.execute(sql`set local enable_seqscan = off`);
        for (const idx of ["records_list_idx", "records_owner_created_idx", "records_stage_created_idx", "records_search_prefix_idx"]) await tx.execute(sql.raw(`drop index ${idx}`));
        const rows = await tx.execute<{ "QUERY PLAN": string }>(sql`explain select r.id from records r where ${buildWhere(ws.admin, lead, { q: "+91 98765 43210" })}`);
        plan = rows.map((r) => r["QUERY PLAN"]).join("\n");
        tx.rollback();
      })
      .catch((e) => {
        if (!(e instanceof TransactionRollbackError)) throw e;
      });
    expect(plan).toContain("records_search_digits_trgm");
    expect(plan).toMatch(/Index Cond: \(search_digits ~~ '%9876543210;%'::text\)/);
  });

  it("the upgrade backfill fills rows written before F14, idempotently", async () => {
    await db.update(records).set({ searchDigits: null }).where(eq(records.workspaceId, ws.workspace.id));
    expect((await listRecords(ws.admin, "lead", { q: "098765-43210" })).records).toEqual([]);
    const filled = await db.transaction((tx) => backfillSearchDigits(tx, ws.workspace.id));
    expect(filled).toBeGreaterThanOrEqual(2);
    expect(await db.transaction((tx) => backfillSearchDigits(tx, ws.workspace.id))).toBe(0);
    expect((await listRecords(ws.admin, "lead", { q: "098765-43210" })).records.map((r) => r.id)).toEqual([id]);
    const [row] = await db.select({ d: records.searchDigits }).from(records).where(eq(records.id, id));
    expect(row.d).toBe("919876543210;");
  });
});
