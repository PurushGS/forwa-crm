import { readJson, withApi } from "@/server/http/handler";
import { getRoutingRule, putRoutingRule, routingRuleInputSchema } from "@/server/modules/routing/service";

type P = { object: string };
export const GET = withApi<P>(async ({ actor, params }) => getRoutingRule(actor, params.object));
export const PUT = withApi<P>(async ({ actor, req, params }) => putRoutingRule(actor, params.object, routingRuleInputSchema.parse(await readJson(req))));
