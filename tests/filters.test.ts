import { beforeAll, describe, expect, it } from "vitest";
import { bulkWrite } from "@/server/modules/records/bulk";
import { listRecords } from "@/server/modules/records/service";
import { setupWorkspace, type TestWorkspace } from "./helpers";

let ws: TestWorkspace;
beforeAll(async () => {
  ws = await setupWorkspace();
  await bulkWrite(
    ws.admin,
    "lead",
    [
      { data: { name: "Alpha", email: "a@x.com", stage: "new", deal_value: 100, city: "Pune" } },
      { data: { name: "Beta", email: "b@x.com", stage: "won", deal_value: 5000, city: "Delhi" } },
      { data: { name: "Gamma", email: "c@x.com", stage: "won", deal_value: 900 } },
      { data: { name: "O'Brien; drop table records;--", email: "d@x.com", stage: "lost", lost_reason: "other" } },
    ],
    { mode: "create", source: "test" },
  );
});

const names = async (filters: { field: string; op: string; value?: unknown }[], sort?: { field: string; dir: "asc" | "desc" }) =>
  (await listRecords(ws.admin, "lead", { filters, sort })).records.map((r) => r.data.name);

describe("filter DSL", () => {
  it("supports eq / in / contains / numeric ranges / empty checks", async () => {
    expect((await names([{ field: "stage", op: "eq", value: "Won" }])).sort()).toEqual(["Beta", "Gamma"]);
    expect((await names([{ field: "stage", op: "in", value: ["new", "lost"] }])).length).toBe(2);
    expect(await names([{ field: "name", op: "contains", value: "alp" }])).toEqual(["Alpha"]);
    expect(await names([{ field: "deal_value", op: "gt", value: 500 }], { field: "deal_value", dir: "asc" })).toEqual(["Gamma", "Beta"]);
    expect((await names([{ field: "city", op: "is_empty" }])).length).toBe(2);
    expect(await names([{ field: "createdAt", op: "gte", value: "2000-01-01" }, { field: "email", op: "eq", value: "A@X.com" }])).toEqual(["Alpha"]);
  });

  it("treats values as data, never SQL", async () => {
    expect(await names([{ field: "name", op: "eq", value: "O'Brien; drop table records;--" }])).toHaveLength(1);
    expect(await names([{ field: "name", op: "contains", value: "%" }])).toHaveLength(0);
  });

  it("rejects unknown or injection-shaped field keys and operators", async () => {
    for (const field of ["data->>'x'", "name') or 1=1--", "nope", "r.id"]) {
      await expect(listRecords(ws.admin, "lead", { filters: [{ field, op: "eq", value: "x" }] })).rejects.toMatchObject({ code: "bad_request" });
    }
    await expect(listRecords(ws.admin, "lead", { filters: [{ field: "name", op: "; delete", value: "x" }] })).rejects.toMatchObject({ code: "bad_request" });
    await expect(listRecords(ws.admin, "lead", { sort: { field: "name; drop", dir: "asc" } })).rejects.toMatchObject({ code: "bad_request" });
  });
});
