import { apiKeyActorLabel, type Actor } from "../auth/actor";
import { readSessionToken, SESSION_COOKIE } from "../auth/session";
import { AppError } from "../lib/errors";
import { resolveApiKey } from "../modules/apikeys/service";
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

/** Bearer API key takes precedence over the session cookie. */
export async function resolveActor(req: Request): Promise<Actor> {
  const auth = req.headers.get("authorization");
  if (auth?.toLowerCase().startsWith("bearer ")) {
    const key = await resolveApiKey(auth.slice(7).trim());
    if (!key) throw new AppError("unauthorized", "Invalid or revoked API key");
    const limit = apiKeyLimiter.take(key.id);
    if (!limit.ok) throw new AppError("rate_limited", "Rate limit exceeded", { retryAfter: limit.retryAfter });
    return { workspaceId: key.workspaceId, userId: null, role: key.role, label: apiKeyActorLabel(key.kind, key.name), via: "api_key", apiKeyId: key.id, kind: key.kind };
  }
  const userId = await readSessionToken(readCookie(req, SESSION_COOKIE));
  const session = userId ? await loadSessionUser(userId) : null;
  if (!session) throw new AppError("unauthorized", "Sign in or provide an API key");
  return { workspaceId: session.workspaceId, userId: session.user.id, role: session.user.role, label: session.user.name, via: "session" };
}
