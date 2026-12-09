import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { POST as loginPOST } from "@/app/api/auth/login/route";
import { PATCH as recordPATCH } from "@/app/api/v1/objects/[object]/records/[id]/route";
import { POST as createPOST } from "@/app/api/v1/objects/[object]/records/route";
import { PATCH as taskPATCH } from "@/app/api/v1/tasks/[id]/route";
import { createRecord } from "@/server/modules/records/service";
import { createTask, listTasks } from "@/server/modules/tasks/service";
import { call, setupWorkspace, type TestWorkspace } from "./helpers";

let ws: TestWorkspace;
beforeAll(async () => {
  ws = await setupWorkspace();
});

describe("Idempotency-Key is scoped per actor (QA #3)", () => {
  it("another user's replay of a PATCH key does not leak the first user's record", async () => {
    const lead = await createRecord(ws.admin, "lead", { data: { name: "Private" }, ownerId: ws.agent1.userId });
    const key = { "idempotency-key": randomUUID() };
    const body = { data: { city: "Pune" } };
    const params = { object: "lead", id: lead.id };
    const first = await call(recordPATCH, { method: "PATCH", path: `/api/v1/objects/lead/records/${lead.id}`, body, params, headers: { ...key, cookie: await ws.cookieFor(2) } });
    expect(first.status).toBe(200);
    const other = await call(recordPATCH, { method: "PATCH", path: `/api/v1/objects/lead/records/${lead.id}`, body, params, headers: { ...key, cookie: await ws.cookieFor(3) } });
    expect(other.status).toBe(404);
    expect(other.headers.get("idempotent-replayed")).toBeNull();
    expect(other.text).not.toContain("Private");
  });

  it("two users reusing one key on POST each get their own record", async () => {
    const key = { "idempotency-key": randomUUID() };
    const body = { data: { name: "Same body" } };
    const opts = { method: "POST", path: "/api/v1/objects/lead/records", body, params: { object: "lead" } };
    const a = await call(createPOST, { ...opts, headers: { ...key, cookie: await ws.cookieFor(2) } });
    const b = await call(createPOST, { ...opts, headers: { ...key, cookie: await ws.cookieFor(3) } });
    expect([a.status, b.status]).toEqual([201, 201]);
    expect(b.headers.get("idempotent-replayed")).toBeNull();
    expect(b.json?.data).toMatchObject({ ownerId: ws.agent2.userId });
    expect((b.json?.data as { id: string }).id).not.toBe((a.json?.data as { id: string }).id);
    const replay = await call(createPOST, { ...opts, headers: { ...key, cookie: await ws.cookieFor(2) } });
    expect(replay.headers.get("idempotent-replayed")).toBe("true");
  });
});

describe("Task recordId must be visible to the actor (QA #7)", () => {
  it("an agent cannot attach a task to another agent's record", async () => {
    const theirs = await createRecord(ws.admin, "lead", { data: { name: "Hidden Lead" }, ownerId: ws.agent2.userId });
    const task = await createTask(ws.agent1, { title: "Mine" });
    const res = await call(taskPATCH, { method: "PATCH", body: { recordId: theirs.id }, params: { id: task.id }, headers: { cookie: await ws.cookieFor(2) } });
    expect(res.status).toBe(404);
    expect((await listTasks(ws.agent1, {})).find((t) => t.id === task.id)).toMatchObject({ recordId: null });
  });

  it("a task on a record the agent cannot see does not reveal the record's name", async () => {
    const theirs = await createRecord(ws.admin, "lead", { data: { name: "Secret Lead" }, ownerId: ws.agent2.userId });
    const task = await createTask(ws.admin, { title: "Assigned to agent1", assigneeId: ws.agent1.userId, recordId: theirs.id });
    const listed = (await listTasks(ws.agent1, {})).find((t) => t.id === task.id);
    expect(listed?.record?.title ?? null).toBeNull();
    expect(JSON.stringify(listed)).not.toContain("Secret Lead");
  });
});

describe("Login rate limit ignores X-Forwarded-For (QA #8)", () => {
  it("rotating X-Forwarded-For does not reset the per-email limit", async () => {
    const email = `nobody-${randomUUID()}@test.dev`;
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) {
      const res = await call(loginPOST, { method: "POST", body: { email, password: "wrong" }, headers: { "x-forwarded-for": `10.0.0.${i}` } });
      statuses.push(res.status);
    }
    expect(statuses.slice(0, 10).every((s) => s === 401)).toBe(true);
    expect(statuses.slice(10)).toEqual([429, 429]);
  });

  it("the platform IP header separates clients", async () => {
    const email = `nobody-${randomUUID()}@test.dev`;
    for (let i = 0; i < 10; i++) await call(loginPOST, { method: "POST", body: { email, password: "wrong" }, headers: { "x-real-ip": "203.0.113.1" } });
    const other = await call(loginPOST, { method: "POST", body: { email, password: "wrong" }, headers: { "x-real-ip": "203.0.113.2" } });
    expect(other.status).toBe(401);
  });
});
