import { beforeAll, describe, expect, it } from "vitest";
import { exportCsv } from "@/server/modules/exports/service";
import { runImport, sheetCsvUrl, fetchSheet } from "@/server/modules/imports/service";
import { listRecords } from "@/server/modules/records/service";
import { csvStream, setupWorkspace, type TestWorkspace } from "./helpers";

let ws: TestWorkspace;
beforeAll(async () => {
  ws = await setupWorkspace();
});

const N = 10_000;
function* rows(extraCity = "") {
  yield "Full Name,Email,Phone,Stage,Lead Source,Deal Value,City,Owner";
  for (let i = 0; i < N; i++) yield `Person ${i},person${i}@example.com,+91 90000 ${String(i).padStart(5, "0")},${i % 2 ? "New" : "Qualified"},Website,"1,000",${extraCity || "Pune"},${i % 10 === 0 ? ws.users[2].email : ""}`;
}

describe("CSV import + export", () => {
  it(`imports ${N.toLocaleString()} rows with upsert and reports throughput`, async () => {
    const mapping = { "Full Name": "name", Email: "email", Phone: "phone", Stage: "stage", "Lead Source": "source", "Deal Value": "deal_value", City: "city", Owner: "__owner" };
    const t0 = performance.now();
    const job = await runImport(ws.admin, "lead", { kind: "csv", fileName: "leads.csv", body: csvStream(rows()) }, { mode: "upsert", mapping });
    const ms = performance.now() - t0;
    console.log(`[perf] import ${N} rows: ${ms.toFixed(0)}ms (${Math.round(N / (ms / 1000))} rows/s)`);
    expect(job).toMatchObject({ status: "completed", total: N, created: N, updated: 0, failed: 0 });

    const t1 = performance.now();
    const again = await runImport(ws.admin, "lead", { kind: "csv", body: csvStream(rows("Mumbai")) }, { mode: "upsert", mapping });
    const ms2 = performance.now() - t1;
    console.log(`[perf] re-import (all updates) ${N} rows: ${ms2.toFixed(0)}ms (${Math.round(N / (ms2 / 1000))} rows/s)`);
    expect(again).toMatchObject({ created: 0, updated: N, failed: 0 });

    const agentView = await listRecords(ws.agent1, "lead", { pageSize: 1 });
    expect(agentView.meta.total).toBe(N / 10);
    const mumbai = await listRecords(ws.admin, "lead", { filters: [{ field: "city", op: "eq", value: "Mumbai" }], pageSize: 1 });
    expect(mumbai.meta.total).toBe(N);
  });

  it("auto-maps headers and reports per-row errors with CSV row numbers", async () => {
    const csv = ["name,email,stage", "Ok Row,ok@row.com,new", "Bad Email,nope,new", ",missing@name.com,new", "Bad Stage,bs@row.com,zzz"];
    const job = await runImport(ws.admin, "lead", { kind: "csv", body: csvStream(csv) }, { mode: "upsert" });
    expect(job).toMatchObject({ total: 4, created: 1, failed: 3 });
    expect(job.errors.map((e) => e.row)).toEqual([3, 4, 5]);
  });

  it("streams an export of every matching record", async () => {
    const t0 = performance.now();
    const { stream, filename } = await exportCsv(ws.admin, "lead", { filters: [{ field: "city", op: "eq", value: "Mumbai" }] });
    const text = await new Response(stream).text();
    console.log(`[perf] export ${N} rows: ${(performance.now() - t0).toFixed(0)}ms, ${(text.length / 1e6).toFixed(1)}MB`);
    const lines = text.trim().split("\r\n");
    expect(filename).toMatch(/^lead-export-/);
    expect(lines[0]).toContain("id,name,email,phone,stage");
    expect(lines).toHaveLength(N + 1);
  });

  it("builds Google Sheets export URLs and rejects private sheets", async () => {
    expect(sheetCsvUrl("https://docs.google.com/spreadsheets/d/abc_123-X/edit#gid=777")).toBe("https://docs.google.com/spreadsheets/d/abc_123-X/export?format=csv&gid=777");
    const html = (async () => new Response("<html>login</html>", { headers: { "content-type": "text/html" } })) as typeof fetch;
    await expect(fetchSheet("https://docs.google.com/spreadsheets/d/x/edit", html)).rejects.toMatchObject({ code: "validation_failed" });
    const csv = (async () => new Response("name,email\nSheet Person,sheet@x.com\n", { headers: { "content-type": "text/csv" } })) as typeof fetch;
    const job = await runImport(ws.admin, "lead", await fetchSheet("https://docs.google.com/spreadsheets/d/x/edit", csv), {});
    expect(job).toMatchObject({ source: "sheet", created: 1 });
  });
});
