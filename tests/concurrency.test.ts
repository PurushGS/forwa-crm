import { sql } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/server/db/client";
import { bulkWrite } from "@/server/modules/records/bulk";
import { listRecords, upsertRecord } from "@/server/modules/records/service";
import { setupWorkspace, type TestWorkspace } from "./helpers";

let ws: TestWorkspace;
beforeAll(async () => {
  ws = await setupWorkspace();
});

const PHONES = ["+91 98111 22334", "91-9811122334", "09811122334", "98111 22334", "9811122334"];

describe("dedupe under concurrency", () => {
  it("20 parallel upserts of one phone (in any format) produce exactly 1 record", async () => {
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) => upsertRecord(ws.admin, "lead", { data: { name: `Racer ${i}`, phone: PHONES[i % PHONES.length], city: `C${i}` } }, { unknown: "strip" })),
    );
    const ids = new Set(results.map((r) => r.record.id));
    expect(ids.size).toBe(1);
    expect(results.filter((r) => r.created)).toHaveLength(1);
    const { meta, records } = await listRecords(ws.admin, "lead", { filters: [{ field: "phone", op: "eq", value: "9811122334" }] });
    expect(meta.total).toBe(1);
    expect(records[0].data.phone).toBe("+919811122334");
  });

  it("parallel bulk batches with overlapping keys never create duplicates or orphan keys", async () => {
    const batch = (offset: number) => Array.from({ length: 300 }, (_, i) => ({ data: { name: `Bulk ${offset + i}`, email: `bulk${(offset + i) % 500}@race.com` } }));
    const results = await Promise.all([0, 100, 200, 300, 400].map((o) => bulkWrite(ws.admin, "lead", batch(o), { mode: "upsert", source: "test" })));
    expect(results.every((r) => r.failed === 0)).toBe(true);
    expect(results.reduce((n, r) => n + r.created, 0)).toBe(500);

    const [{ dupes, orphans }] = await db.execute<{ dupes: number; orphans: number }>(sql`
      select
        (select count(*)::int from (select data->>'email' e from records where workspace_id = ${ws.workspace.id} and deleted_at is null and data->>'email' like '%@race.com' group by 1 having count(*) > 1) d) as dupes,
        (select count(*)::int from records r where r.workspace_id = ${ws.workspace.id} and r.data->>'email' like '%@race.com'
           and not exists (select 1 from record_keys k where k.record_id = r.id and k.field_key = 'email')) as orphans`);
    expect({ dupes, orphans }).toEqual({ dupes: 0, orphans: 0 });
  });

  it("a bulk update that would steal another record's key fails that row only", async () => {
    await bulkWrite(ws.admin, "lead", [{ data: { name: "Owner A", email: "a@steal.com", phone: "9000011111" } }, { data: { name: "Owner B", email: "b@steal.com" } }], { mode: "create", source: "test" });
    const res = await bulkWrite(ws.admin, "lead", [{ data: { email: "b@steal.com", phone: "9000011111" } }, { data: { email: "a@steal.com", city: "Ooty" } }], { mode: "upsert", source: "test" });
    expect(res).toMatchObject({ updated: 1, failed: 1 });
    expect(res.errors[0]).toMatchObject({ index: 0, error: expect.stringContaining("phone") });
  });
});
