import { beforeAll, describe, expect, it } from "vitest";
import { listActivities } from "@/server/modules/activities/service";
import { createRecord, deleteRecord, getRecord, listRecords, updateRecord, upsertRecord } from "@/server/modules/records/service";
import { AppError } from "@/server/lib/errors";
import { setupWorkspace, type TestWorkspace } from "./helpers";

let ws: TestWorkspace;
beforeAll(async () => {
  ws = await setupWorkspace();
});

describe("record service", () => {
  it("creates with normalized values and an audit entry", async () => {
    const r = await createRecord(ws.admin, "lead", { data: { name: "  Priya Nair ", email: "Priya@Example.COM", phone: "+91 98765-43210", stage: "Qualified", deal_value: "1,20,000" } });
    expect(r.data).toMatchObject({ name: "Priya Nair", email: "priya@example.com", phone: "+919876543210", stage: "qualified", deal_value: 120000 });
    expect(r.ownerId).toBe(ws.admin.userId);
    const acts = await listActivities(ws.admin, "lead", r.id);
    expect(acts.map((a) => a.type)).toEqual(["created"]);
  });

  it("rejects invalid values, unknown fields and missing required fields with 422", async () => {
    await expect(createRecord(ws.admin, "lead", { data: { name: "X", email: "not-an-email" } })).rejects.toMatchObject({ code: "validation_failed" });
    await expect(createRecord(ws.admin, "lead", { data: { name: "X", nope: 1 } })).rejects.toMatchObject({ code: "validation_failed" });
    await expect(createRecord(ws.admin, "lead", { data: { email: "a@b.co" } })).rejects.toMatchObject({ code: "validation_failed" });
    await expect(createRecord(ws.admin, "lead", { data: { name: "X", stage: "bogus" } })).rejects.toMatchObject({ code: "validation_failed" });
  });

  it("enforces unique fields with 409 naming the existing record", async () => {
    const a = await createRecord(ws.admin, "lead", { data: { name: "Dup", email: "dup@x.com" } });
    const err = await createRecord(ws.admin, "lead", { data: { name: "Dup 2", email: "DUP@x.com" } }).catch((e) => e);
    expect(err).toBeInstanceOf(AppError);
    expect(err.code).toBe("conflict");
    expect(err.details.existingRecordId).toBe(a.id);
  });

  it("upserts by any unique field", async () => {
    const first = await upsertRecord(ws.admin, "lead", { data: { name: "Up Sert", phone: "9000000001" } });
    expect(first.created).toBe(true);
    const second = await upsertRecord(ws.admin, "lead", { data: { phone: "90000 00001", email: "up@sert.com", city: "Pune" } });
    expect(second.created).toBe(false);
    expect(second.record.id).toBe(first.record.id);
    expect(second.record.data).toMatchObject({ name: "Up Sert", email: "up@sert.com", city: "Pune" });
    // The newly added email is now a dedupe key too.
    const third = await upsertRecord(ws.admin, "lead", { data: { email: "up@sert.com", priority: "hot" } });
    expect(third.record.id).toBe(first.record.id);
  });

  it("updates with diff, stage and owner audit; null clears a field", async () => {
    const r = await createRecord(ws.admin, "lead", { data: { name: "Stage Test", city: "Delhi", stage: "new" } });
    const u = await updateRecord(ws.admin, "lead", r.id, { data: { stage: "contacted", city: null }, ownerId: ws.agent1.userId });
    expect(u.data.city).toBeUndefined();
    expect(u.ownerId).toBe(ws.agent1.userId);
    expect(u.owner?.name).toBeTruthy();
    const types = (await listActivities(ws.admin, "lead", r.id)).map((a) => a.type).sort();
    expect(types).toEqual(["created", "owner_changed", "stage_changed", "updated"]);
  });

  it("soft-deletes and frees unique keys", async () => {
    const r = await createRecord(ws.admin, "lead", { data: { name: "Gone", email: "gone@x.com" } });
    await deleteRecord(ws.admin, "lead", r.id);
    await expect(getRecord(ws.admin, "lead", r.id)).rejects.toMatchObject({ code: "not_found" });
    const again = await createRecord(ws.admin, "lead", { data: { name: "Back", email: "gone@x.com" } });
    expect(again.id).not.toBe(r.id);
  });

  it("lists with search, pagination and total", async () => {
    const { records, meta } = await listRecords(ws.admin, "lead", { q: "priya", pageSize: 10 });
    expect(records.length).toBeGreaterThan(0);
    expect(meta.total).toBe(records.length);
    await expect(getRecord(ws.admin, "lead", "not-a-uuid")).rejects.toMatchObject({ code: "not_found" });
  });
});
