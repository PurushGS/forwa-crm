import { readJson, withApi } from "@/server/http/handler";
import { deleteField, fieldPatchSchema, updateField } from "@/server/modules/metadata/service";

type P = { object: string; fieldKey: string };
export const PATCH = withApi<P>(async ({ actor, req, params }) => updateField(actor, params.object, params.fieldKey, fieldPatchSchema.parse(await readJson(req))));
export const DELETE = withApi<P>(async ({ actor, params }) => {
  await deleteField(actor, params.object, params.fieldKey);
});
