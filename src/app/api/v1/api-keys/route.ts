import { readJson, result, withApi } from "@/server/http/handler";
import { apiKeyInputSchema, createApiKey, listApiKeys } from "@/server/modules/apikeys/service";

export const GET = withApi(async ({ actor }) => listApiKeys(actor));
export const POST = withApi(async ({ actor, req }) => result(await createApiKey(actor, apiKeyInputSchema.parse(await readJson(req))), { status: 201 }));
