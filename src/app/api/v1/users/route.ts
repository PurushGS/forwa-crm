import { readJson, result, withApi } from "@/server/http/handler";
import { createUser, listUsers, userInputSchema } from "@/server/modules/users/service";

export const GET = withApi(async ({ actor }) => listUsers(actor));
export const POST = withApi(async ({ actor, req }) => result(await createUser(actor, userInputSchema.parse(await readJson(req))), { status: 201 }));
