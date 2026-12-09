import { sql, TransactionRollbackError } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/server/db/client";
import { createObject, getObject } from "@/server/modules/metadata/service";
import { bulkWrite } from "@/server/modules/records/bulk";
import { recordAccess } from "@/server/modules/access/service";
import { buildOrder, buildWhere } from "@/server/modules/records/filters";
import { createRecord, EXACT_COUNT_LIMIT, listRecords } from "@/server/modules/records/service";
import { searchRecords } from "@/server/modules/search/service";
import { setupWorkspace, type TestWorkspace } from "./helpers";

let ws: TestWorkspace;
beforeAll(async () => {
  ws = await setupWorkspace();
  await bulkWrite(
    ws.admin,
    "lead",
    [
      { data: { name: "Web One", source: "Website", deal_value: 10 } },
      { data: { name: "Web Two", source: "Website", deal_value: 30 } },
      { data: { name: "Ref One", source: "Referral", deal_value: 20 } },
    ],
    { mode: "create", source: "import:csv" },
  );
});

const names = async (filters: { field: string; op: string; value?: unknown }[], sort?: { field: string; dir: "asc" | "desc" }) =>
  (await listRecords(ws.admin, "lead", { filters, sort })).records.map((r) => r.data.name);

describe("data fields win over system columns (QA #4)", () => {
  it("filters and sorts on the Lead Source field, not the import source", async () => {
    expect((await names([{ field: "source", op: "eq", value: "Website" }])).sort()).toEqual(["Web One", "Web Two"]);
    const sorted = await names([{ field: "source", op: "in", value: ["website", "referral"] }], { field: "source", dir: "asc" });
    expect(sorted[0]).toBe("Ref One");
    expect(sorted).toHaveLength(3);
  });

  it("$source still reaches the system column", async () => {
    expect(await names([{ field: "$source", op: "eq", value: "import:csv" }])).toHaveLength(3);
    expect(await names([{ field: "$source", op: "eq", value: "website" }])).toEqual([]);
    expect(await names([{ field: "$createdAt", op: "gte", value: "2000-01-01" }])).toHaveLength(3);
  });
});

describe("number and currency reject non-numeric input (QA #5)", () => {
  it.each(["abc", "N/A", "invalid", "12abc", "-"])("deal_value %j is a 422 field error", async (value) => {
    await expect(createRecord(ws.admin, "lead", { data: { name: "X", deal_value: value } })).rejects.toMatchObject({ code: "validation_failed", details: { fields: { deal_value: "must be a number" } } });
  });

  it("still accepts formatted numbers", async () => {
    const r = await createRecord(ws.admin, "lead", { data: { name: "Formatted", deal_value: "₹ 1,250.50" } });
    expect(r.data.deal_value).toBe(1250.5);
  });
});

describe("bad filter values are 422, not 500 (QA #9)", () => {
  it.each([
    [{ field: "ownerId", op: "eq", value: "abc" }],
    [{ field: "createdAt", op: "eq", value: "yesterday-ish" }],
    [{ field: "updatedAt", op: "gt", value: "unknown" }],
    [{ field: "name", op: "in", value: [] }],
    [{ field: "ownerId", op: "nin", value: [] }],
    [{ field: "deal_value", op: "gt", value: "lots" }],
  ])("%j", async (filter) => {
    await expect(listRecords(ws.admin, "lead", { filters: [filter] })).rejects.toMatchObject({ code: "validation_failed" });
  });

  it("createdAt eq the returned (millisecond) value finds the record", async () => {
    const r = await createRecord(ws.admin, "lead", { data: { name: "Timestamped" } });
    expect(await names([{ field: "createdAt", op: "eq", value: r.createdAt }])).toEqual(["Timestamped"]);
    expect(await names([{ field: "createdAt", op: "lte", value: r.createdAt }])).toContain("Timestamped");
    expect(await names([{ field: "createdAt", op: "gt", value: r.createdAt }])).not.toContain("Timestamped");
  });
});

describe("1–2 character search uses a prefix match (QA #16)", () => {
  it("matches leading text for short terms and substrings for longer ones", async () => {
    const r = await createRecord(ws.admin, "lead", { data: { name: "Zx Prefix" } });
    expect((await listRecords(ws.admin, "lead", { q: "zx" })).records.map((x) => x.id)).toEqual([r.id]);
    expect((await searchRecords(ws.admin, "zx")).map((h) => h.id)).toEqual([r.id]);
    expect((await listRecords(ws.admin, "lead", { q: "fi" })).records).toEqual([]);
    expect((await listRecords(ws.admin, "lead", { q: "efi" })).records.map((x) => x.id)).toEqual([r.id]);
  });
});

/**
 * EXPLAIN with seq/bitmap scans off and, optionally, competing indexes dropped inside a rolled-back
 * transaction: proves the query shape can be served by the named index, independent of how small the
 * test tables are.
 */
async function plan(objectKey: string, query: Parameters<typeof buildWhere>[2], opts: { actor?: typeof ws.admin; ordered?: boolean; drop?: string[] } = {}) {
  const obj = await getObject(ws.workspace.id, objectKey);
  const actor = opts.actor ?? ws.admin;
  const access = await recordAccess(actor, obj);
  let out = "";
  await db
    .transaction(async (tx) => {
      await tx.execute(sql`set local enable_seqscan = off`);
      await tx.execute(sql`set local enable_bitmapscan = off`);
      for (const idx of opts.drop ?? []) await tx.execute(sql.raw(`drop index ${idx}`));
      const rows = await tx.execute<{ "QUERY PLAN": string }>(
        opts.ordered === false
          ? sql`explain select count(*) from records r where ${buildWhere(actor, obj, query, access)}`
          : sql`explain select r.id from records r where ${buildWhere(actor, obj, query, access)} order by ${buildOrder(obj, query.sort)} limit 50`,
      );
      out = rows.map((r) => r["QUERY PLAN"]).join("\n");
      tx.rollback();
    })
    .catch((e) => {
      if (!(e instanceof TransactionRollbackError)) throw e;
    });
  return out;
}

describe("list queries match their indexes (scale benchmark)", () => {
  it("default order reads records_list_idx without a sort step", async () => {
    const p = await plan("lead", {});
    expect(p).toContain("records_list_idx");
    expect(p).not.toMatch(/\bSort\b/);
  });

  it("agent lists use records_owner_created_idx", async () => {
    expect(await plan("lead", {}, { actor: ws.agent1, ordered: false, drop: ["records_list_idx"] })).toContain("records_owner_created_idx");
  });

  it("stage eq uses records_stage_created_idx", async () => {
    expect(await plan("lead", { filters: [{ field: "stage", op: "eq", value: "won" }] }, { ordered: false, drop: ["records_list_idx", "records_owner_created_idx"] })).toContain("records_stage_created_idx");
    const won = await createRecord(ws.admin, "lead", { data: { name: "Stage Won", stage: "Won" } });
    expect((await listRecords(ws.admin, "lead", { filters: [{ field: "stage", op: "eq", value: "won" }] })).records.map((r) => r.id)).toContain(won.id);
  });

  it("short search uses records_search_prefix_idx", async () => {
    expect(await plan("lead", { q: "zx" }, { ordered: false, drop: ["records_list_idx", "records_owner_created_idx", "records_stage_created_idx"] })).toContain("records_search_prefix_idx");
  });
});

describe("list totals are capped and estimated past the limit", () => {
  it("returns an exact total for small sets and an estimate above the limit", async () => {
    await createObject(ws.admin, { key: "bulkrow", label: "Row", pluralLabel: "Rows" });
    expect((await listRecords(ws.admin, "bulkrow", {})).meta).toEqual({ page: 1, pageSize: 50, total: 0 });
    const n = EXACT_COUNT_LIMIT + 1;
    for (let i = 0; i < n; i += 1000) {
      await bulkWrite(ws.admin, "bulkrow", Array.from({ length: Math.min(1000, n - i) }, (_, j) => ({ data: { name: `Row ${i + j}` } })), { mode: "create", source: "test" });
    }
    await db.execute(sql`analyze records`);
    const { meta } = await listRecords(ws.admin, "bulkrow", { pageSize: 1 });
    expect(meta.totalIsEstimate).toBe(true);
    expect(meta.total).toBeGreaterThan(EXACT_COUNT_LIMIT);
    const filtered = await listRecords(ws.admin, "bulkrow", { q: "row 999" });
    expect(filtered.meta).toMatchObject({ total: 11 });
    expect(filtered.meta).not.toHaveProperty("totalIsEstimate");
  });
});
