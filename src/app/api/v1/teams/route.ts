import { readJson, result, withApi } from "@/server/http/handler";
import { createTeam, listTeams, teamInputSchema } from "@/server/modules/teams/service";

export const GET = withApi(async ({ actor }) => listTeams(actor));
export const POST = withApi(async ({ actor, req }) => result(await createTeam(actor, teamInputSchema.parse(await readJson(req))), { status: 201 }));
