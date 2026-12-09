import { beforeAll, describe, expect, it } from "vitest";
import { listApiKeys } from "@/server/modules/apikeys/service";
import { createRecord, deleteRecord, getRecord, listRecords, updateRecord } from "@/server/modules/records/service";
import { searchRecords } from "@/server/modules/search/service";
import { setupWorkspace, type TestWorkspace } from "./helpers";

let ws: TestWorkspace;
let mine: string;
let theirs: string;
beforeAll(async () => {
  ws = await setupWorkspace();
  mine = (await createRecord(ws.admin, "lead", { data: { name: "Agent One Lead", email: "one@x.com" }, ownerId: ws.agent1.userId })).id;
  theirs = (await createRecord(ws.admin, "lead", { data: { name: "Agent Two Lead", email: "two@x.com" }, ownerId: ws.agent2.userId })).id;
});

describe("RBAC", () => {
  it("agents only see their own records (list, get, search)", async () => {
    const { records } = await listRecords(ws.agent1, "lead", {});
    expect(records.map((r) => r.id)).toEqual([mine]);
    await expect(getRecord(ws.agent1, "lead", theirs)).rejects.toMatchObject({ code: "not_found" });
    expect((await searchRecords(ws.agent1, "agent")).map((h) => h.id)).toEqual([mine]);
    expect((await listRecords(ws.manager, "lead", {})).records).toHaveLength(2);
  });

  it("agents cannot edit others' records, reassign, or delete", async () => {
    await expect(updateRecord(ws.agent1, "lead", theirs, { data: { city: "X" } })).rejects.toMatchObject({ code: "not_found" });
    await expect(updateRecord(ws.agent1, "lead", mine, { data: {}, ownerId: ws.agent2.userId })).rejects.toMatchObject({ code: "forbidden" });
    await expect(deleteRecord(ws.agent1, "lead", mine)).rejects.toMatchObject({ code: "forbidden" });
  });

  it("agent-created records are always owned by the agent", async () => {
    const r = await createRecord(ws.agent1, "lead", { data: { name: "Self" } });
    expect(r.ownerId).toBe(ws.agent1.userId);
    await expect(createRecord(ws.agent1, "lead", { data: { name: "Other" }, ownerId: ws.agent2.userId })).resolves.toMatchObject({ ownerId: ws.agent1.userId });
  });

  it("only admins manage integrations", async () => {
    await expect(listApiKeys(ws.marketing)).rejects.toMatchObject({ code: "forbidden" });
    await expect(listApiKeys(ws.manager)).rejects.toMatchObject({ code: "forbidden" });
    await expect(listApiKeys(ws.admin)).resolves.toEqual([]);
  });

  it("isolates workspaces", async () => {
    const other = await setupWorkspace();
    await expect(getRecord(other.admin, "lead", mine)).rejects.toMatchObject({ code: "not_found" });
  });
});
