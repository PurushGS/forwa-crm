import { readJson, withApi } from "@/server/http/handler";
import { deleteOutbound, outboundPatchSchema, updateOutbound } from "@/server/modules/webhooks/outbound";

type P = { id: string };
export const PATCH = withApi<P>(async ({ actor, req, params }) => updateOutbound(actor, params.id, outboundPatchSchema.parse(await readJson(req))));
export const DELETE = withApi<P>(async ({ actor, params }) => {
  await deleteOutbound(actor, params.id);
});
