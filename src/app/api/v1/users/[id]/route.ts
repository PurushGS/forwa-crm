import { readJson, withApi } from "@/server/http/handler";
import { updateUser, userPatchSchema } from "@/server/modules/users/service";

type P = { id: string };
export const PATCH = withApi<P>(async ({ actor, req, params }) => updateUser(actor, params.id, userPatchSchema.parse(await readJson(req))));
