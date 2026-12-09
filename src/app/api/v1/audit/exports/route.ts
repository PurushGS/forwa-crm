import { intParam, searchParams, withApi } from "@/server/http/handler";
import { listExportLogs } from "@/server/modules/audit/service";

export const GET = withApi(async ({ actor, req }) => {
  const sp = searchParams(req);
  return listExportLogs(actor, { limit: intParam(sp.get("limit"), 50), before: sp.get("before") });
});
