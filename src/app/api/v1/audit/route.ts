import { intParam, searchParams, withApi } from "@/server/http/handler";
import { listAuditEvents } from "@/server/modules/audit/service";

export const GET = withApi(async ({ actor, req }) => listAuditEvents(actor, { limit: intParam(searchParams(req).get("limit"), 50) }));
