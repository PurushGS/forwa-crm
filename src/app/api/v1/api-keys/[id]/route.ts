import { readJson, withApi } from "@/server/http/handler";
import { apiKeyPatchSchema, revokeApiKey, updateApiKey } from "@/server/modules/apikeys/service";

export const PATCH = withApi<{ id: string }>(async ({ actor, params, req }) => updateApiKey(actor, params.id, apiKeyPatchSchema.parse(await readJson(req))));

export const DELETE = withApi<{ id: string }>(async ({ actor, params }) => {
  await revokeApiKey(actor, params.id);
});
