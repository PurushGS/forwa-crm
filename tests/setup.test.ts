import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getObject, invalidateMetadata } from "@/server/modules/metadata/service";
import { ensureDefaultSchema, registerSystemFields, registerUpgradeStep } from "@/server/modules/setup/default-schema";
import { setupWorkspace, type TestWorkspace } from "./helpers";

let ws: TestWorkspace;
let stepRuns = 0;

beforeAll(async () => {
  ws = await setupWorkspace();
  registerSystemFields("test", "lead", [
    { key: "test_score", label: "Test score", type: "number", showInTable: false },
    { key: "city", label: "Renamed City", type: "text" },
  ]);
  registerSystemFields("test", "no_such_object", [{ key: "x", label: "X", type: "text" }]);
  registerUpgradeStep({ name: "test.count", run: async () => void stepRuns++ });
});
afterAll(() => invalidateMetadata(ws.workspace.id));

describe("ensureDefaultSchema", () => {
  it("adds missing system fields to existing workspaces, keeps existing ones, and is idempotent", async () => {
    const first = await ensureDefaultSchema(ws.workspace.id);
    expect(first.addedFields).toEqual(["lead.test_score"]);
    expect(first.steps).toContain("test.count");
    const lead = await getObject(ws.workspace.id, "lead");
    const added = lead.fields.find((f) => f.key === "test_score")!;
    expect(added).toMatchObject({ type: "number", isSystem: true, showInTable: false });
    expect(added.position).toBeGreaterThan(Math.max(...lead.fields.filter((f) => f.key !== "test_score").map((f) => f.position)));
    expect(lead.fields.find((f) => f.key === "city")?.label).toBe("City");

    const again = await ensureDefaultSchema(ws.workspace.id);
    expect(again.addedFields).toEqual([]);
    expect(stepRuns).toBe(2);
  });
});
