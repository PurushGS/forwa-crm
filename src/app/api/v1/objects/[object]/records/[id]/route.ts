import { readJson, withApi } from "@/server/http/handler";
import { deleteRecord, getRecord, recordInputSchema, updateRecord } from "@/server/modules/records/service";

type P = { object: string; id: string };
export const GET = withApi<P>(async ({ actor, params }) => getRecord(actor, params.object, params.id));
export const PATCH = withApi<P>(async ({ actor, req, params }) => updateRecord(actor, params.object, params.id, recordInputSchema.parse(await readJson(req)), { source: actor.via }));
export const DELETE = withApi<P>(async ({ actor, params }) => {
  await deleteRecord(actor, params.object, params.id);
});
