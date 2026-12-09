/**
 * Every /api/v1 route and the methods it exports. Next answers an unexported method with an empty 405
 * and an unknown path with its HTML 404; the proxy uses this table to answer both with the JSON error
 * envelope instead. tests/routes.test.ts fails when this drifts from src/app/api/v1.
 */
export const API_ROUTES: Record<string, readonly string[]> = {
  "/api/v1/api-keys": ["GET", "POST"],
  "/api/v1/api-keys/[id]": ["DELETE"],
  "/api/v1/imports": ["GET"],
  "/api/v1/imports/[id]": ["GET"],
  "/api/v1/me": ["GET"],
  "/api/v1/notifications": ["GET"],
  "/api/v1/notifications/read": ["POST"],
  "/api/v1/objects": ["GET", "POST"],
  "/api/v1/objects/[object]/export": ["GET"],
  "/api/v1/objects/[object]/fields": ["POST"],
  "/api/v1/objects/[object]/fields/[fieldKey]": ["PATCH", "DELETE"],
  "/api/v1/objects/[object]/import": ["POST"],
  "/api/v1/objects/[object]/records": ["GET", "POST", "PUT"],
  "/api/v1/objects/[object]/records/bulk": ["POST"],
  "/api/v1/objects/[object]/records/[id]": ["GET", "PATCH", "DELETE"],
  "/api/v1/objects/[object]/records/[id]/activities": ["GET", "POST"],
  "/api/v1/objects/[object]/views": ["GET", "POST"],
  "/api/v1/openapi.json": ["GET"],
  "/api/v1/roles": ["GET", "POST"],
  "/api/v1/roles/[key]": ["GET", "PATCH", "DELETE"],
  "/api/v1/search": ["GET"],
  "/api/v1/tasks": ["GET", "POST"],
  "/api/v1/teams": ["GET", "POST"],
  "/api/v1/teams/[id]": ["GET", "PATCH", "DELETE"],
  "/api/v1/tasks/[id]": ["PATCH"],
  "/api/v1/users": ["GET", "POST"],
  "/api/v1/users/[id]": ["PATCH"],
  "/api/v1/views": ["GET"],
  "/api/v1/views/[id]": ["PATCH", "DELETE"],
  "/api/v1/webhooks/inbound": ["GET", "POST"],
  "/api/v1/webhooks/inbound/[id]": ["PATCH", "DELETE"],
  "/api/v1/webhooks/inbound/[id]/events": ["GET"],
  "/api/v1/webhooks/outbound": ["GET", "POST"],
  "/api/v1/webhooks/outbound/[id]": ["PATCH", "DELETE"],
  "/api/v1/webhooks/outbound/[id]/deliveries": ["GET"],
};

const isParam = (segment: string) => segment.startsWith("[");

/** The methods a path accepts (HEAD/OPTIONS included, as Next implements them), or null for an unknown path. */
export function allowedMethods(pathname: string): string[] | null {
  const parts = pathname.replace(/\/+$/, "").split("/");
  let best: { methods: readonly string[]; params: number } | null = null;
  for (const [pattern, methods] of Object.entries(API_ROUTES)) {
    const segs = pattern.split("/");
    if (segs.length !== parts.length || !segs.every((s, i) => isParam(s) ? !!parts[i] : s === parts[i])) continue;
    // Static segments win over dynamic ones (records/bulk over records/[id]), as in Next's router.
    const params = segs.filter(isParam).length;
    if (!best || params < best.params) best = { methods, params };
  }
  if (!best) return null;
  return [...best.methods, ...(best.methods.includes("GET") ? ["HEAD"] : []), "OPTIONS"];
}
