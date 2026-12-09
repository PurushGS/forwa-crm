import { readJson, withApi } from "@/server/http/handler";
import { deleteInbound, inboundPatchSchema, updateInbound } from "@/server/modules/webhooks/inbound";

type P = { id: string };
export const PATCH = withApi<P>(async ({ actor, req, params }) => updateInbound(actor, params.id, inboundPatchSchema.parse(await readJson(req))));
export const DELETE = withApi<P>(async ({ actor, params }) => {
  await deleteInbound(actor, params.id);
});
