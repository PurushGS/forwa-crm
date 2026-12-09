import { intParam, readJson, result, searchParams, withApi } from "@/server/http/handler";
import { activityInputSchema, addActivity, listActivities } from "@/server/modules/activities/service";

type P = { object: string; id: string };
export const GET = withApi<P>(async ({ actor, req, params }) => listActivities(actor, params.object, params.id, intParam(searchParams(req).get("limit"), 200)));
export const POST = withApi<P>(async ({ actor, req, params }) =>
  result(await addActivity(actor, params.object, params.id, activityInputSchema.parse(await readJson(req))), { status: 201 }),
);
