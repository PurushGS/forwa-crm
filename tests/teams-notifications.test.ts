import { beforeAll, describe, expect, it } from "vitest";
import { POST as readPOST } from "@/app/api/v1/notifications/read/route";
import { GET as notificationsGET } from "@/app/api/v1/notifications/route";
import { DELETE as teamDELETE, PATCH as teamPATCH } from "@/app/api/v1/teams/[id]/route";
import { GET as teamsGET, POST as teamsPOST } from "@/app/api/v1/teams/route";
import { db } from "@/server/db/client";
import { createRecord } from "@/server/modules/records/service";
import { notify } from "@/server/modules/notifications/service";
import { listUsers } from "@/server/modules/users/service";
import { call, setupWorkspace, type TestWorkspace } from "./helpers";

let ws: TestWorkspace;
beforeAll(async () => {
  ws = await setupWorkspace();
});

describe("teams", () => {
  it("admin creates, renames, re-staffs and deletes a team; others can only read", async () => {
    const admin = { cookie: await ws.cookieFor(0) };
    const [, , a1, a2] = ws.users;
    const created = await call(teamsPOST, { method: "POST", headers: admin, body: { name: "Inside Sales", leadUserId: ws.users[1].id, memberIds: [a1.id, a2.id] } });
    expect(created.status).toBe(201);
    const team = created.json!.data as { id: string; memberIds: string[] };
    expect(team.memberIds.sort()).toEqual([a1.id, a2.id].sort());
    expect((await listUsers(ws.admin)).find((u) => u.id === a1.id)?.teamId).toBe(team.id);

    const dup = await call(teamsPOST, { method: "POST", headers: admin, body: { name: "Inside Sales" } });
    expect(dup.status).toBe(409);
    const badUser = await call(teamsPOST, { method: "POST", headers: admin, body: { name: "X", memberIds: ["00000000-0000-4000-8000-000000000000"] } });
    expect(badUser.status).toBe(422);

    const patched = await call(teamPATCH, { method: "PATCH", headers: admin, params: { id: team.id }, body: { name: "Inbound", memberIds: [a1.id] } });
    expect(patched.json?.data).toMatchObject({ name: "Inbound", memberIds: [a1.id], leadUserId: ws.users[1].id });

    const agent = { cookie: await ws.cookieFor(2) };
    expect((await call(teamsGET, { headers: agent })).json?.data).toHaveLength(1);
    expect((await call(teamsPOST, { method: "POST", headers: agent, body: { name: "Rogue" } })).status).toBe(403);
    expect((await call(teamDELETE, { method: "DELETE", headers: agent, params: { id: team.id } })).status).toBe(403);

    expect((await call(teamDELETE, { method: "DELETE", headers: admin, params: { id: team.id } })).status).toBe(204);
    expect((await listUsers(ws.admin)).find((u) => u.id === a1.id)?.teamId).toBeNull();
  });
});

describe("notifications", () => {
  it("notify() writes in the caller's tx; users list, count and mark their own as read", async () => {
    const lead = await createRecord(ws.admin, "lead", { data: { name: "Notify Me" } });
    await db.transaction((tx) =>
      notify(tx, ws.workspace.id, [
        { userId: ws.users[2].id, type: "record.assigned", title: "New lead", recordId: lead.id },
        { userId: ws.users[2].id, type: "record.re_enquiry", title: "Lead enquired again", body: "Notify Me" },
        { userId: ws.users[3].id, type: "record.assigned", title: "Someone else's" },
        { userId: null, type: "ignored", title: "No user" },
      ]),
    );
    // A rolled-back transaction leaves no notification behind.
    await expect(
      db.transaction(async (tx) => {
        await notify(tx, ws.workspace.id, [{ userId: ws.users[2].id, type: "x", title: "Ghost" }]);
        throw new Error("rollback");
      }),
    ).rejects.toThrow("rollback");

    const agent = { cookie: await ws.cookieFor(2) };
    const all = await call(notificationsGET, { headers: agent, path: "/api/v1/notifications" });
    expect(all.json?.meta).toEqual({ unread: 2 });
    const items = all.json!.data as { id: string; title: string; recordId: string | null }[];
    expect(items.map((n) => n.title).sort()).toEqual(["Lead enquired again", "New lead"]);

    const first = items.find((n) => n.recordId === lead.id)!;
    expect(first).toMatchObject({ objectKey: "lead", type: "record.assigned" });
    const read = await call(readPOST, { method: "POST", headers: agent, body: { ids: [first.id] } });
    expect(read.json?.data).toEqual({ updated: 1 });
    const unread = await call(notificationsGET, { headers: agent, path: "/api/v1/notifications?unread=1" });
    expect(unread.json?.data).toHaveLength(1);
    expect(unread.json?.meta).toEqual({ unread: 1 });

    // Another user's ids are not theirs to mark.
    const other = await call(readPOST, { method: "POST", headers: { cookie: await ws.cookieFor(3) }, body: { ids: [items[1].id] } });
    expect(other.json?.data).toEqual({ updated: 0 });

    expect((await call(readPOST, { method: "POST", headers: agent, body: { all: true } })).json?.data).toEqual({ updated: 1 });
    expect((await call(notificationsGET, { headers: agent, path: "/api/v1/notifications?unread=1" })).json?.meta).toEqual({ unread: 0 });
    expect((await call(readPOST, { method: "POST", headers: agent, body: {} })).status).toBe(422);
  });
});
