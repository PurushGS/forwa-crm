import { readJson, result, withApi } from "@/server/http/handler";
import { createInbound, inboundInputSchema, listInbound } from "@/server/modules/webhooks/inbound";

export const GET = withApi(async ({ actor }) => listInbound(actor));
export const POST = withApi(async ({ actor, req }) => result(await createInbound(actor, inboundInputSchema.parse(await readJson(req))), { status: 201 }));
