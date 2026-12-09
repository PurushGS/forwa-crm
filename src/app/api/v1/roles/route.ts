import { readJson, result, withApi } from "@/server/http/handler";
import { createRole, listRoles, roleInputSchema } from "@/server/modules/roles/service";

export const GET = withApi(async ({ actor }) => listRoles(actor));
export const POST = withApi(async ({ actor, req }) => result(await createRole(actor, roleInputSchema.parse(await readJson(req))), { status: 201 }));
