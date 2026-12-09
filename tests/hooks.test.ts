import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { POST as hookPOST } from "@/app/api/hooks/[token]/route";
import { POST as bulkPOST } from "@/app/api/v1/objects/[object]/records/bulk/route";
import { PATCH as recordPATCH } from "@/app/api/v1/objects/[object]/records/[id]/route";
import { listActivities } from "@/server/modules/activities/service";
import { bulkWrite } from "@/server/modules/records/bulk";
import { registerRecordHook } from "@/server/modules/records/hooks";
import { createRecord, getRecord, listRecords, updateRecord, upsertRecord } from "@/server/modules/records/service";
import { createInbound } from "@/server/modules/webhooks/inbound";
import { call, setupWorkspace, type TestWorkspace } from "./helpers";

let ws: TestWorkspace;
const unregister: (() => void)[] = [];
const seen: string[] = [];

beforeAll(async () => {
  ws = await setupWorkspace();
  unregister.push(
    registerRecordHook({
      name: "test.capture",
      objects: ["lead"],
      beforeCreate(ctx, rows) {
        seen.push(`create:${rows.length}`);
        for (const r of rows) {
          if (r.data.name === "REJECT") ctx.reject(r, "Rejected by hook");
          r.data.city ??= "Hooktown";
          // Routing-style: only when the caller gave no owner.
          if (r.requestedOwnerId === undefined && String(r.data.name).startsWith("Route")) r.ownerId = ws.users[3].id;
        }
      },
      beforeUpdate(ctx, rows) {
        seen.push(`update:${rows.length}`);
        for (const r of rows) {
          if (r.patch.city === "Forbidden") ctx.reject(r, "City is forbidden");
          if (ctx.upsert) r.data.notes = "re-enquiry";
        }
      },
      afterWrite(ctx, { created, updated }) {
        return {
          activities: [
            ...created.map((c) => ({ recordId: c.id, type: "note" as const, body: `hook:created:${ctx.source}` })),
            ...updated.filter(() => ctx.upsert).map((u) => ({ recordId: u.id, type: "note" as const, body: "hook:upsert" })),
          ],
        };
      },
    }),
    // A second hook proves ordering: it runs first and sees no mutations from test.capture yet.
    registerRecordHook({
      name: "test.first",
      objects: ["lead"],
      order: 10,
      beforeCreate(_ctx, rows) {
        for (const r of rows) if (r.data.city === undefined && r.data.name === "Ordered") r.data.priority = "hot";
      },
    }),
    registerRecordHook({
      name: "test.other-object",
      objects: ["cohort"],
      beforeCreate: () => {
        throw new Error("must not run for leads");
      },
    }),
  );
});
afterAll(() => unregister.forEach((u) => u()));

const notes = async (id: string) => (await listActivities(ws.admin, "lead", id)).filter((a) => a.type === "note").map((a) => a.body);

describe("record hooks", () => {
  it("single create: mutates data and owner, runs in order, adds an activity", async () => {
    const r = await createRecord(ws.admin, "lead", { data: { name: "Route Me", email: "route@x.com" } });
    expect(r.data.city).toBe("Hooktown");
    expect(r.ownerId).toBe(ws.users[3].id);
    expect(await notes(r.id)).toEqual(["hook:created:session"]);

    const explicit = await createRecord(ws.admin, "lead", { data: { name: "Route Not", city: "Pune" }, ownerId: ws.users[1].id });
    expect(explicit.ownerId).toBe(ws.users[1].id);
    expect(explicit.data.city).toBe("Pune");

    expect((await createRecord(ws.admin, "lead", { data: { name: "Ordered" } })).data.priority).toBe("hot");
  });

  it("single create: rejection throws and writes nothing", async () => {
    await expect(createRecord(ws.admin, "lead", { data: { name: "REJECT", email: "reject@x.com" } })).rejects.toMatchObject({ code: "validation_failed", message: "Rejected by hook" });
    expect((await listRecords(ws.admin, "lead", { q: "reject@x.com" })).meta.total).toBe(0);
  });

  it("update: hooks see the patch, can reject over REST, and upserts are flagged", async () => {
    const r = await createRecord(ws.admin, "lead", { data: { name: "Upd", email: "upd@x.com" } });
    const patched = await call(recordPATCH, { method: "PATCH", body: { data: { city: "Forbidden" } }, params: { object: "lead", id: r.id }, headers: { cookie: await ws.cookieFor(0) } });
    expect(patched.status).toBe(422);
    expect(patched.json?.error?.message).toBe("City is forbidden");
    expect((await getRecord(ws.admin, "lead", r.id)).data.city).toBe("Hooktown");

    const plain = await updateRecord(ws.admin, "lead", r.id, { data: { city: "Delhi" } });
    expect(plain.data).toMatchObject({ city: "Delhi" });
    expect(plain.data.notes).toBeUndefined();

    // An upsert that changes nothing the caller sent still reaches the hook (re-enquiry use case).
    const up = await upsertRecord(ws.admin, "lead", { data: { email: "upd@x.com" } });
    expect(up.created).toBe(false);
    expect(up.record.data.notes).toBe("re-enquiry");
    expect(await notes(r.id)).toContain("hook:upsert");
  });

  it("bulk upsert: one hook call per batch, per-row rejects, activities for written rows", async () => {
    await createRecord(ws.admin, "lead", { data: { name: "Existing", email: "bulk-existing@x.com" } });
    seen.length = 0;
    const res = await call(bulkPOST, {
      method: "POST",
      params: { object: "lead" },
      headers: { cookie: await ws.cookieFor(0) },
      body: {
        mode: "upsert",
        records: [
          { data: { name: "Bulk One", email: "bulk1@x.com" } },
          { data: { name: "REJECT", email: "bulk-reject@x.com" } },
          { data: { name: "Route Bulk", email: "bulk2@x.com" } },
          { data: { email: "bulk-existing@x.com", city: "Forbidden" } },
          { data: { email: "bulk-existing@x.com", priority: "warm" } },
        ],
      },
    });
    expect(res.json?.data).toMatchObject({ created: 2, updated: 0, failed: 2 });
    expect((res.json!.data as { errors: unknown[] }).errors).toEqual([
      { index: 1, error: "Rejected by hook" },
      { index: 3, error: "City is forbidden" },
    ]);
    // Rows 3 and 4 collapse into one update before hooks run; one call per phase for the batch.
    expect(seen).toEqual(["create:3", "update:1"]);

    const [routed] = (await listRecords(ws.admin, "lead", { q: "bulk2@x.com" })).records;
    expect(routed).toMatchObject({ ownerId: ws.users[3].id, data: { city: "Hooktown" } });
    expect(await notes(routed.id)).toEqual(["hook:created:session"]);

    const ok = await bulkWrite(ws.admin, "lead", [{ data: { email: "bulk-existing@x.com", priority: "warm" } }], { mode: "upsert", source: "import:csv" });
    expect(ok).toMatchObject({ updated: 1, failed: 0 });
    const [existing] = (await listRecords(ws.admin, "lead", { q: "bulk-existing@x.com" })).records;
    expect(existing.data).toMatchObject({ priority: "warm", notes: "re-enquiry" });
  });

  it("inbound webhook: single and array payloads run the same hooks", async () => {
    const hook = await createInbound(ws.admin, { name: "Form", objectKey: "lead", defaults: { stage: "new" } });
    const token = hook.url.split("/").pop()!;
    const one = await call(hookPOST, { method: "POST", body: { name: "Route Hook", email: "hook1@x.com" }, params: { token } });
    const id = (one.json!.data as { recordId: string }).recordId;
    expect(await getRecord(ws.admin, "lead", id)).toMatchObject({ ownerId: ws.users[3].id, data: { city: "Hooktown" } });
    expect(await notes(id)).toEqual(["hook:created:webhook"]);

    const again = await call(hookPOST, { method: "POST", body: { name: "Route Hook", email: "hook1@x.com" }, params: { token } });
    expect(again.json?.data).toMatchObject({ created: false });
    expect((await getRecord(ws.admin, "lead", id)).data.notes).toBe("re-enquiry");

    const arr = await call(hookPOST, { method: "POST", body: [{ name: "REJECT", email: "hook2@x.com" }, { name: "Arr", email: "hook3@x.com" }], params: { token } });
    expect(arr.json?.data).toMatchObject({ bulk: { created: 1, failed: 1, errors: [{ index: 0, error: "Rejected by hook" }] } });
  });

  it("a throwing hook rolls back the whole write", async () => {
    const off = registerRecordHook({
      name: "test.boom",
      objects: ["lead"],
      afterWrite: () => {
        throw new Error("boom");
      },
    });
    try {
      await expect(bulkWrite(ws.admin, "lead", [{ data: { name: "Boom", email: "boom@x.com" } }], { mode: "upsert", source: "api" })).rejects.toThrow("boom");
      expect((await listRecords(ws.admin, "lead", { q: "boom@x.com" })).meta.total).toBe(0);
    } finally {
      off();
    }
  });
});
