import { and, eq, sql } from "drizzle-orm";
import type { Actor } from "../auth/actor";
import { db } from "../db/client";
import { idempotencyKeys } from "../db/schema";
import { sha256 } from "../lib/crypto";
import { AppError } from "../lib/errors";

const METHODS = new Set(["POST", "PUT", "PATCH"]);
const TTL_HOURS = 24;

/**
 * Stripe-style Idempotency-Key: the first response for (workspace, actor, method, path, key) is stored
 * and replayed for retries, so clients can safely retry writes after timeouts. Reusing a key for a
 * different body is a 422; a retry while the first attempt is still running is a 409.
 * Scoping by actor matters: a replay returns the stored body without re-running RBAC, so another user
 * or API key must never hit the same entry.
 */
const actorScope = (actor: Actor) => (actor.userId ? `user:${actor.userId}` : actor.apiKeyId ? `key:${actor.apiKeyId}` : `${actor.via}:${actor.label}`);

export async function withIdempotency(req: Request, actor: Actor, run: () => Promise<Response>): Promise<Response> {
  const key = req.headers.get("idempotency-key");
  if (!key || !METHODS.has(req.method)) return run();
  if (key.length > 255) throw new AppError("bad_request", "Idempotency-Key must be at most 255 characters");

  const route = `${req.method} ${new URL(req.url).pathname}`;
  const scopedKey = sha256(`${actorScope(actor)}\n${route}\n${key}`);
  const fingerprint = sha256(`${route}\n${await req.clone().text()}`);
  const where = and(eq(idempotencyKeys.workspaceId, actor.workspaceId), eq(idempotencyKeys.key, scopedKey));
  await db.delete(idempotencyKeys).where(and(where, sql`created_at < now() - make_interval(hours => ${TTL_HOURS})`));

  const claimed = await db.insert(idempotencyKeys).values({ workspaceId: actor.workspaceId, key: scopedKey, fingerprint }).onConflictDoNothing().returning({ key: idempotencyKeys.key });
  if (!claimed.length) {
    const [prior] = await db.select().from(idempotencyKeys).where(where);
    if (prior?.fingerprint !== fingerprint) throw new AppError("validation_failed", "Idempotency-Key was already used for a different request");
    if (prior.status == null) throw new AppError("conflict", "A request with this Idempotency-Key is still in progress");
    return Response.json(prior.response, { status: prior.status, headers: { "idempotent-replayed": "true" } });
  }

  let res: Response;
  try {
    res = await run();
  } catch (e) {
    await db.delete(idempotencyKeys).where(where);
    throw e;
  }
  // Only cache definitive JSON outcomes; server errors and streams stay retryable.
  if (res.status >= 500 || !res.headers.get("content-type")?.includes("application/json")) {
    await db.delete(idempotencyKeys).where(where);
    return res;
  }
  const body = await res.clone().json();
  await db.update(idempotencyKeys).set({ status: res.status, response: body }).where(where);
  return res;
}
