import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { POST as hookPOST } from "@/app/api/hooks/[token]/route";
import { db } from "@/server/db/client";
import { webhookDeliveries } from "@/server/db/schema";
import { signPayload } from "@/server/lib/crypto";
import { createRecord, getRecord, listRecords, updateRecord } from "@/server/modules/records/service";
import { processDueDeliveries } from "@/server/modules/webhooks/dispatcher";
import { createInbound } from "@/server/modules/webhooks/inbound";
import { createOutbound, listDeliveries } from "@/server/modules/webhooks/outbound";
import { call, setupWorkspace, type TestWorkspace } from "./helpers";

let ws: TestWorkspace;
const received: { headers: IncomingHttpHeaders; body: string }[] = [];
let failNext = 0;
const server = createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    received.push({ headers: req.headers, body });
    res.statusCode = failNext-- > 0 ? 500 : 200;
    res.end("ok");
  });
});

beforeAll(async () => {
  ws = await setupWorkspace();
  await new Promise<void>((r) => server.listen(0, r));
});
afterAll(() => server.close());

describe("inbound webhooks", () => {
  it("maps a nested payload, applies defaults and upserts on repeat", async () => {
    const hook = await createInbound(ws.admin, { name: "Landing page", objectKey: "lead", mapping: { name: "contact.full_name", email: "contact.email", utm_source: "utm.source" }, defaults: { source: "website", stage: "new" } });
    const token = hook.url.split("/").pop()!;
    const payload = { contact: { full_name: "Hook Person", email: "Hook@X.com" }, utm: { source: "google" }, ignored: true };
    const first = await call(hookPOST, { method: "POST", body: payload, params: { token } });
    expect(first.status).toBe(202);
    expect(first.json?.data).toMatchObject({ created: true });
    const id = (first.json!.data as { recordId: string }).recordId;
    expect((await getRecord(ws.admin, "lead", id)).data).toMatchObject({ name: "Hook Person", email: "hook@x.com", source: "website", stage: "new", utm_source: "google" });

    const second = await call(hookPOST, { method: "POST", body: payload, params: { token } });
    expect(second.json?.data).toMatchObject({ created: false, recordId: id });
  });

  it("accepts arrays and form-encoded bodies; rejects bad tokens", async () => {
    const hook = await createInbound(ws.admin, { name: "Raw", objectKey: "lead" });
    const token = hook.url.split("/").pop()!;
    const arr = await call(hookPOST, { method: "POST", body: [{ name: "A1", email: "a1@x.com" }, { name: "A2", email: "a2@x.com" }, { email: "noname@x.com" }], params: { token } });
    expect(arr.json?.data).toMatchObject({ bulk: { created: 2, failed: 1 } });
    const form = await call(hookPOST, { method: "POST", raw: "name=Form+Fill&email=form%40x.com", headers: { "content-type": "application/x-www-form-urlencoded" }, params: { token } });
    expect(form.status).toBe(202);
    const bad = await call(hookPOST, { method: "POST", body: { name: "x" }, params: { token: "wh_nope" } });
    expect(bad.status).toBe(404);
    expect(bad.json?.error?.code).toBe("not_found");
  });
});

describe("outbound webhooks", () => {
  it("writes deliveries in the outbox and delivers signed payloads with retry", async () => {
    const sub = await createOutbound(ws.admin, { name: "Sink", url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/hook`, events: ["record.created", "record.stage_changed"], objectKeys: ["lead"] });
    const rec = await createRecord(ws.admin, "lead", { data: { name: "Outbox", stage: "new" } });
    await updateRecord(ws.admin, "lead", rec.id, { data: { stage: "won" } });
    await updateRecord(ws.admin, "lead", rec.id, { data: { city: "Goa" } }); // record.updated: not subscribed

    const pending = await db.select().from(webhookDeliveries).where(eq(webhookDeliveries.subscriptionId, sub.id));
    expect(pending.map((d) => d.event).sort()).toEqual(["record.created", "record.stage_changed"]);

    failNext = 1; // first attempt fails -> retried later with backoff
    await processDueDeliveries();
    const afterFirst = await listDeliveries(ws.admin, sub.id);
    expect(afterFirst.filter((d) => d.status === "delivered")).toHaveLength(1);
    const retry = afterFirst.find((d) => d.status === "pending")!;
    expect(retry.attempts).toBe(1);
    expect(retry.lastError).toBe("HTTP 500");

    await db.update(webhookDeliveries).set({ nextAttemptAt: new Date() }).where(eq(webhookDeliveries.id, retry.id));
    await processDueDeliveries();
    expect((await listDeliveries(ws.admin, sub.id)).every((d) => d.status === "delivered")).toBe(true);

    const last = received.at(-1)!;
    const expected = signPayload(sub.secret, String(last.headers["x-crm-timestamp"]), last.body);
    expect(last.headers["x-crm-signature"]).toBe(expected);
    const body = JSON.parse(last.body);
    expect(body).toMatchObject({ type: expect.stringMatching(/^record\./), workspaceId: ws.workspace.id, data: { record: { id: rec.id } } });
  });

  it("emits no events for rolled-back writes", async () => {
    const before = (await listRecords(ws.admin, "lead", { pageSize: 1 })).meta.total;
    const count = async () => (await db.select().from(webhookDeliveries)).length;
    const n = await count();
    await expect(createRecord(ws.admin, "lead", { data: { name: "Dup", email: "hook@x.com" } })).rejects.toMatchObject({ code: "conflict" });
    expect(await count()).toBe(n);
    expect((await listRecords(ws.admin, "lead", { pageSize: 1 })).meta.total).toBe(before);
  });
});
