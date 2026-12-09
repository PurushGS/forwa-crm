import { readJson, withApi } from "@/server/http/handler";
import { deleteTeam, getTeam, teamPatchSchema, updateTeam } from "@/server/modules/teams/service";

type P = { id: string };
export const GET = withApi<P>(async ({ actor, params }) => getTeam(actor, params.id));
export const PATCH = withApi<P>(async ({ actor, req, params }) => updateTeam(actor, params.id, teamPatchSchema.parse(await readJson(req))));
export const DELETE = withApi<P>(async ({ actor, params }) => {
  await deleteTeam(actor, params.id);
});
