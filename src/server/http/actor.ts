import type { Actor } from "../auth/actor";
import { readSessionToken, SESSION_COOKIE } from "../auth/session";
import { AppError } from "../lib/errors";
import { resolveApiKey } from "../modules/apikeys/service";
import { resolveAccess } from "../modules/roles/service";
import { loadSessionUser } from "../modules/users/service";
import { apiKeyLimiter } from "./rate-limit";

function readCookie(req: Request, name: string): string | undefined {
  const header = req.headers.get("cookie");
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return undefined;
}

/**
 * Bearer API key takes precedence over the session cookie. The actor carries its role's permissions
 * and record scope, read from the (cached) roles table on every request, so role edits apply without
 * a restart.
 */
export async function resolveActor(req: Request): Promise<Actor> {
  const auth = req.headers.get("authorization");
  if (auth?.toLowerCase().startsWith("bearer ")) {
    const key = await resolveApiKey(auth.slice(7).trim());
    if (!key) throw new AppError("unauthorized", "Invalid or revoked API key");
    const limit = apiKeyLimiter.take(key.id);
    if (!limit.ok) throw new AppError("rate_limited", "Rate limit exceeded", { retryAfter: limit.retryAfter });
    const access = await resolveAccess(key.workspaceId, key.role);
    return { workspaceId: key.workspaceId, userId: null, role: key.role, label: `API key: ${key.name}`, via: "api_key", apiKeyId: key.id, teamId: null, ...access };
  }
  const userId = await readSessionToken(readCookie(req, SESSION_COOKIE));
  const session = userId ? await loadSessionUser(userId) : null;
  if (!session) throw new AppError("unauthorized", "Sign in or provide an API key");
  const access = await resolveAccess(session.workspaceId, session.user.role);
  return { workspaceId: session.workspaceId, userId: session.user.id, role: session.user.role, label: session.user.name, via: "session", teamId: session.user.teamId, ...access };
}
