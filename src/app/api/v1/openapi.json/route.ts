import { withApi } from "@/server/http/handler";
import { buildOpenApi } from "@/server/http/openapi";
import { listObjects } from "@/server/modules/metadata/service";

export const GET = withApi(async ({ actor, req }) => Response.json(buildOpenApi(await listObjects(actor.workspaceId), new URL(req.url).origin)));
