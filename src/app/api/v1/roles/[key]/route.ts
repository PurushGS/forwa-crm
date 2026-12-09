import { readJson, withApi } from "@/server/http/handler";
import { deleteRole, getRole, rolePatchSchema, updateRole } from "@/server/modules/roles/service";

type P = { key: string };
export const GET = withApi<P>(async ({ actor, params }) => getRole(actor, params.key));
export const PATCH = withApi<P>(async ({ actor, req, params }) => updateRole(actor, params.key, rolePatchSchema.parse(await readJson(req))));
export const DELETE = withApi<P>(async ({ actor, params }) => {
  await deleteRole(actor, params.key);
});
