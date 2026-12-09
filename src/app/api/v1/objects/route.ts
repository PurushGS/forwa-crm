import { readJson, result, withApi } from "@/server/http/handler";
import { createObject, listObjects, objectInputSchema } from "@/server/modules/metadata/service";

export const GET = withApi(async ({ actor }) => listObjects(actor.workspaceId));
export const POST = withApi(async ({ actor, req }) => result(await createObject(actor, objectInputSchema.parse(await readJson(req))), { status: 201 }));
