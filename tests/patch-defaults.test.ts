import { beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { PATCH as fieldPATCH } from "@/app/api/v1/objects/[object]/fields/[fieldKey]/route";
import { PATCH as viewPATCH } from "@/app/api/v1/views/[id]/route";
import { PATCH as inboundPATCH } from "@/app/api/v1/webhooks/inbound/[id]/route";
import { PATCH as outboundPATCH } from "@/app/api/v1/webhooks/outbound/[id]/route";
import { patchSchema } from "@/server/lib/zod";
import { createObject, getObject } from "@/server/modules/metadata/service";
import { createView } from "@/server/modules/views/service";
import { createInbound } from "@/server/modules/webhooks/inbound";
import { createOutbound } from "@/server/modules/webhooks/outbound";
import { call, setupWorkspace, type TestWorkspace } from "./helpers";

let ws: TestWorkspace;
let cookie: string;
beforeAll(async () => {
  ws = await setupWorkspace();
  cookie = await ws.cookieFor(0);
});

const patch = <P extends Record<string, string>>(handler: Parameters<typeof call<P>>[0], params: P, body: unknown) =>
  call(handler, { method: "PATCH", body, params, headers: { cookie } });

describe("PATCH never applies schema defaults (QA #1, #2)", () => {
  it("patchSchema keeps omitted keys omitted", () => {
    const s = z.object({ name: z.string(), enabled: z.boolean().default(true), tags: z.array(z.string()).default([]) });
    expect(patchSchema(s).parse({ name: "x" })).toEqual({ name: "x" });
    expect(patchSchema(s).parse({ enabled: false })).toEqual({ enabled: false });
    expect(() => patchSchema(s).parse({ enabled: "no" })).toThrow();
  });

  it("renaming lead.email keeps it unique; renaming stage keeps its options", async () => {
    const before = await getObject(ws.workspace.id, "lead");
    const res = await patch(fieldPATCH, { object: "lead", fieldKey: "email" }, { label: "E-mail" });
    expect(res.status).toBe(200);
    expect(res.json?.data).toMatchObject({ label: "E-mail", isUnique: true });
    const stage = await patch(fieldPATCH, { object: "lead", fieldKey: "stage" }, { label: "Pipeline" });
    expect((stage.json?.data as { config: unknown }).config).toEqual(before.fields.find((f) => f.key === "stage")!.config);
  });

  it("renaming a required select field keeps required, choices and showInTable", async () => {
    const config = { options: [{ value: "blue", label: "Blue" }] };
    await createObject(ws.admin, { key: "paint", label: "Paint", pluralLabel: "Paints", fields: [{ key: "colour", label: "Colour", type: "select", config, required: true, isUnique: true, showInTable: false }] });
    const res = await patch(fieldPATCH, { object: "paint", fieldKey: "colour" }, { label: "Color" });
    expect(res.json?.data).toMatchObject({ label: "Color", config, required: true, isUnique: true, showInTable: false });
  });

  it("toggling an inbound hook keeps its mapping and defaults", async () => {
    const hook = await createInbound(ws.admin, { name: "Form", objectKey: "lead", mapping: { name: "full_name" }, defaults: { city: "Pune" } });
    const off = await patch(inboundPATCH, { id: hook.id }, { enabled: false });
    expect(off.json?.data).toMatchObject({ enabled: false, mapping: { name: "full_name" }, defaults: { city: "Pune" } });
    const renamed = await patch(inboundPATCH, { id: hook.id }, { name: "Renamed" });
    expect(renamed.json?.data).toMatchObject({ name: "Renamed", enabled: false, mapping: { name: "full_name" }, defaults: { city: "Pune" } });
  });

  it("toggling or renaming an outbound subscription keeps its scope", async () => {
    const sub = await createOutbound(ws.admin, { name: "Scoped", url: "http://127.0.0.1:9/hook", events: ["record.created"], objectKeys: ["lead"] });
    const off = await patch(outboundPATCH, { id: sub.id }, { enabled: false });
    expect(off.json?.data).toMatchObject({ enabled: false, events: ["record.created"], objectKeys: ["lead"] });
    const renamed = await patch(outboundPATCH, { id: sub.id }, { name: "Renamed" });
    expect(renamed.json?.data).toMatchObject({ name: "Renamed", enabled: false, events: ["record.created"], objectKeys: ["lead"] });
    expect((await patch(outboundPATCH, { id: sub.id }, {})).json?.data).toMatchObject({ name: "Renamed" });
  });

  it("renaming a private view keeps it private with its filters", async () => {
    const filters = [{ field: "city", op: "eq" as const, value: "Pune" }];
    const view = await createView(ws.admin, "lead", { name: "Mine", filters, shared: false, layout: "board" });
    const res = await patch(viewPATCH, { id: view.id }, { name: "Renamed" });
    expect(res.json?.data).toMatchObject({ name: "Renamed", shared: false, filters, layout: "board" });
  });
});
