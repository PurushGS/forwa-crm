import { readJson, withApi } from "@/server/http/handler";
import { deleteView, updateView, viewPatchSchema } from "@/server/modules/views/service";

type P = { id: string };
export const PATCH = withApi<P>(async ({ actor, req, params }) => updateView(actor, params.id, viewPatchSchema.parse(await readJson(req))));
export const DELETE = withApi<P>(async ({ actor, params }) => {
  await deleteView(actor, params.id);
});
