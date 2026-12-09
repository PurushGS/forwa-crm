import { beforeAll, describe, expect, it, onTestFinished } from "vitest";
import Papa from "papaparse";
import { pg } from "@/server/db/client";
import { exportCsv, neutralizeFormula } from "@/server/modules/exports/service";
import { runImport } from "@/server/modules/imports/service";
import { createObject } from "@/server/modules/metadata/service";
import { bulkWrite } from "@/server/modules/records/bulk";
import { createRecord, listRecords } from "@/server/modules/records/service";
import { csvStream, setupWorkspace, type TestWorkspace } from "./helpers";

let ws: TestWorkspace;
beforeAll(async () => {
  ws = await setupWorkspace();
});

describe("malformed CSV is reported, not swallowed (QA #11)", () => {
  it("an unterminated quote fails that row instead of silently eating the rest", async () => {
    await createObject(ws.admin, { key: "note_row", label: "Row", pluralLabel: "Rows" });
    const body = csvStream(["name,city", "ok1,Pune", '"broken,Delhi', "ok2,Goa"]);
    const job = await runImport(ws.admin, "note_row", { kind: "csv", body }, {});
    expect(job).toMatchObject({ total: 2, created: 1, failed: 1 });
    expect(job.errors).toEqual([{ row: 3, error: expect.stringMatching(/Malformed CSV/) }]);
    expect((await listRecords(ws.admin, "note_row", {})).records.map((r) => r.data.name)).toEqual(["ok1"]);
  });
});

describe("CSV export neutralizes formulas (QA #12)", () => {
  it.each([
    ["=HYPERLINK(\"http://x\")", "'=HYPERLINK(\"http://x\")"],
    ["+cmd", "'+cmd"],
    ["-2+3", "'-2+3"],
    ["@SUM(A1)", "'@SUM(A1)"],
    ["\tx", "'\tx"],
    ["\rx", "'\rx"],
    ["+919876543210", "+919876543210"],
    ["-12.5", "-12.5"],
    ["plain", "plain"],
  ])("%j -> %j", (input, out) => {
    expect(neutralizeFormula(input)).toBe(out);
  });

  it("exports a dangerous name prefixed, and phones intact", async () => {
    const r = await createRecord(ws.admin, "lead", { data: { name: '=HYPERLINK("http://evil","x")', phone: "9876543210" } });
    const { stream } = await exportCsv(ws.admin, "lead", { filters: [{ field: "phone", op: "eq", value: "9876543210" }] });
    const [row] = Papa.parse<Record<string, string>>(await new Response(stream).text(), { header: true, skipEmptyLines: true }).data;
    expect(row).toMatchObject({ id: r.id, name: `'=HYPERLINK("http://evil","x")`, phone: "+919876543210" });
  });
});

describe("export streams with backpressure (QA #6)", () => {
  it("a paused reader stops cursor reads; reading on fetches the rest", async () => {
    await createObject(ws.admin, { key: "exp_row", label: "Row", pluralLabel: "Rows" });
    const total = 4500;
    for (let i = 0; i < total; i += 1000) {
      await bulkWrite(ws.admin, "exp_row", Array.from({ length: Math.min(1000, total - i) }, (_, j) => ({ data: { name: `Row ${i + j}` } })), { mode: "create", source: "test" });
    }

    // Count cursor batches. Patched by hand: vi.spyOn awaits thenable results, which would run the query eagerly.
    let batches = 0;
    const unsafe = pg.unsafe;
    pg.unsafe = ((...args: Parameters<typeof pg.unsafe>) => {
      const query = unsafe.apply(pg, args);
      const cursor = query.cursor.bind(query) as (n: number) => AsyncIterable<unknown[]>;
      query.cursor = ((n: number) => {
        const it = cursor(n)[Symbol.asyncIterator]();
        return { [Symbol.asyncIterator]: () => ({ next: () => (batches++, it.next()), return: (v?: unknown) => it.return!(v) }) };
      }) as typeof query.cursor;
      return query;
    }) as typeof pg.unsafe;
    onTestFinished(() => {
      pg.unsafe = unsafe;
    });

    const { stream } = await exportCsv(ws.admin, "exp_row", {});
    const reader = stream.getReader();
    await reader.read(); // header
    await new Promise((r) => setTimeout(r, 300));
    expect(batches).toBeLessThanOrEqual(2);

    let text = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      text += new TextDecoder().decode(value);
    }
    expect(text.trim().split("\r\n")).toHaveLength(total);
    expect(batches).toBe(6); // 5 batches + the final empty read
  });

  it("cancelling mid-stream releases the cursor", async () => {
    const { stream } = await exportCsv(ws.admin, "exp_row", {});
    const reader = stream.getReader();
    await reader.read();
    await reader.read();
    await reader.cancel();
    expect((await listRecords(ws.admin, "exp_row", { pageSize: 1 })).meta.total).toBe(4500);
  });
});
