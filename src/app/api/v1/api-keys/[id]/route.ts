import { withApi } from "@/server/http/handler";
import { revokeApiKey } from "@/server/modules/apikeys/service";

export const DELETE = withApi<{ id: string }>(async ({ actor, params }) => {
  await revokeApiKey(actor, params.id);
});
