import { intParam, result, searchParams, withApi } from "@/server/http/handler";
import { listNotifications } from "@/server/modules/notifications/service";

export const GET = withApi(async ({ actor, req }) => {
  const sp = searchParams(req);
  const { items, unread } = await listNotifications(actor, { unread: sp.get("unread") === "1" || sp.get("unread") === "true", limit: intParam(sp.get("limit"), 30) });
  return result(items, { meta: { unread } });
});
