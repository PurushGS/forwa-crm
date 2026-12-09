import { randomUUID } from "node:crypto";
import type { Actor } from "@/server/auth/actor";
import { createSessionToken, SESSION_COOKIE } from "@/server/auth/session";
import type { Role } from "@/server/db/schema";
import { provisionWorkspace } from "@/server/modules/workspaces/provision";

export type TestWorkspace = Awaited<ReturnType<typeof setupWorkspace>>;

/** Fresh isolated workspace per test file, provisioned with the default B2C template. */
export async function setupWorkspace() {
  const tag = randomUUID().slice(0, 8);
  const roles: Role[] = ["admin", "manager", "agent", "agent", "marketing"];
  const { workspace, users } = await provisionWorkspace({
    name: `Test ${tag}`,
    slug: `test-${tag}`,
    users: roles.map((role, i) => ({ name: `${role} ${i}`, email: `${role}${i}-${tag}@test.dev`, role, password: "password123" })),
  });
  const actor = (i: number): Actor => ({ workspaceId: workspace.id, userId: users[i].id, role: users[i].role, label: users[i].name, via: "session" });
  return {
    workspace,
    users,
    admin: actor(0),
    manager: actor(1),
    agent1: actor(2),
    agent2: actor(3),
    marketing: actor(4),
    cookieFor: async (i: number) => `${SESSION_COOKIE}=${await createSessionToken(users[i].id)}`,
  };
}


/** Invoke a Next route handler in-process with a real Request. */
export async function call<P extends Record<string, string>>(
  handler: (req: Request, ctx: { params: Promise<P> }) => Promise<Response>,
  opts: { method?: string; path?: string; body?: unknown; headers?: Record<string, string>; params?: P; raw?: BodyInit },
) {
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  let body: BodyInit | undefined = opts.raw;
  if (opts.body !== undefined) {
    body = JSON.stringify(opts.body);
    headers["content-type"] ??= "application/json";
  }
  const req = new Request(`http://localhost:3000${opts.path ?? "/"}`, { method: opts.method ?? "GET", headers, body });
  const res = await handler(req, { params: Promise.resolve(opts.params ?? ({} as P)) });
  const text = await res.text();
  let json: { data?: unknown; meta?: Record<string, unknown>; error?: { code: string; message: string; details?: unknown } } | null = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, json, text, headers: res.headers };
}

export function csvStream(lines: Iterable<string>): ReadableStream<Uint8Array> {
  const it = lines[Symbol.iterator]();
  const enc = new TextEncoder();
  return new ReadableStream({
    pull(controller) {
      const chunk: string[] = [];
      for (let i = 0; i < 2000; i++) {
        const n = it.next();
        if (n.done) break;
        chunk.push(n.value);
      }
      if (!chunk.length) controller.close();
      else controller.enqueue(enc.encode(chunk.join("\n") + "\n"));
    },
  });
}
