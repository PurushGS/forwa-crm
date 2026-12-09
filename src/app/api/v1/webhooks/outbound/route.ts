import { readJson, result, withApi } from "@/server/http/handler";
import { createOutbound, listOutbound, outboundInputSchema } from "@/server/modules/webhooks/outbound";

export const GET = withApi(async ({ actor }) => listOutbound(actor));
export const POST = withApi(async ({ actor, req }) => result(await createOutbound(actor, outboundInputSchema.parse(await readJson(req))), { status: 201 }));
