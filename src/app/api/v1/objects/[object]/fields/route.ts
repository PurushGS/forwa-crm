import { readJson, result, withApi } from "@/server/http/handler";
import { addField, fieldInputSchema } from "@/server/modules/metadata/service";

export const POST = withApi<{ object: string }>(async ({ actor, req, params }) =>
  result(await addField(actor, params.object, fieldInputSchema.parse(await readJson(req))), { status: 201 }),
);
