import { ZodError } from "zod";
import type { Actor } from "../auth/actor";
import { assertCan, type Permission } from "../auth/policy";
import { AppError } from "../lib/errors";
import { resolveActor } from "./actor";
import { withIdempotency } from "./idempotency";

export type RouteContext<P> = { params: Promise<P> };
type Params = Record<string, string>;

/** Marks a handler result that needs a status code or meta alongside `data`. */
export class ApiResult {
  constructor(
    public data: unknown,
    public init: { status?: number; meta?: Record<string, unknown> } = {},
  ) {}
}
export const result = (data: unknown, init?: ApiResult["init"]) => new ApiResult(data, init);

export function errorResponse(e: unknown): Response {
  if (e instanceof AppError) {
    const headers: HeadersInit = {};
    const retry = (e.details as { retryAfter?: number } | undefined)?.retryAfter;
    if (e.code === "rate_limited" && retry) headers["retry-after"] = String(retry);
    return Response.json({ error: { code: e.code, message: e.message, ...(e.details ? { details: e.details } : {}) } }, { status: e.status, headers });
  }
  if (e instanceof ZodError) {
    const message = e.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; ");
    return Response.json({ error: { code: "validation_failed", message, details: e.issues } }, { status: 422 });
  }
  if (e instanceof SyntaxError) return Response.json({ error: { code: "bad_request", message: "Malformed JSON body" } }, { status: 400 });
  console.error("[api] unhandled error", e);
  return Response.json({ error: { code: "internal", message: "Something went wrong" } }, { status: 500 });
}

function toResponse(out: unknown): Response {
  if (out instanceof Response) return out;
  if (out instanceof ApiResult) return Response.json({ data: out.data, ...(out.init.meta ? { meta: out.init.meta } : {}) }, { status: out.init.status ?? 200 });
  if (out === undefined) return new Response(null, { status: 204 });
  return Response.json({ data: out });
}

type Handler<P> = (ctx: { req: Request; actor: Actor; params: P }) => Promise<unknown>;

/** Authenticated route: resolves the actor, checks an optional permission, maps errors to the envelope. */
export function withApi<P extends Params = Params>(handler: Handler<P>, opts: { permission?: Permission } = {}) {
  return async (req: Request, ctx: RouteContext<P>): Promise<Response> => {
    try {
      const actor = await resolveActor(req);
      if (opts.permission) assertCan(actor, opts.permission);
      const params = await ctx.params;
      return await withIdempotency(req, actor, async () => toResponse(await handler({ req, actor, params })));
    } catch (e) {
      return errorResponse(e);
    }
  };
}

/** Unauthenticated route (login, public webhook receiver): same envelope and error mapping. */
export function withPublic<P extends Params = Params>(handler: (ctx: { req: Request; params: P }) => Promise<unknown>) {
  return async (req: Request, ctx: RouteContext<P>): Promise<Response> => {
    try {
      return toResponse(await handler({ req, params: await ctx.params }));
    } catch (e) {
      return errorResponse(e);
    }
  };
}

export async function readJson(req: Request): Promise<unknown> {
  const text = await req.text();
  return text ? JSON.parse(text) : {};
}

export const searchParams = (req: Request) => new URL(req.url).searchParams;

export function intParam(value: string | null, fallback: number): number {
  const n = value ? Number.parseInt(value, 10) : NaN;
  return Number.isFinite(n) ? n : fallback;
}
