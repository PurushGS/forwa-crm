import { readJson, result, searchParams, withApi } from "@/server/http/handler";
import { parseListParams } from "@/server/http/list-params";
import { createRecord, listRecords, recordInputSchema, upsertRecord } from "@/server/modules/records/service";

type P = { object: string };

export const GET = withApi<P>(async ({ actor, req, params }) => {
  const { records, meta } = await listRecords(actor, params.object, parseListParams(searchParams(req)));
  return result(records, { meta });
});

export const POST = withApi<P>(async ({ actor, req, params }) =>
  result(await createRecord(actor, params.object, recordInputSchema.parse(await readJson(req)), { source: actor.via }), { status: 201 }),
);

/** Upsert by unique fields (email/phone...). */
export const PUT = withApi<P>(async ({ actor, req, params }) => {
  const { record, created } = await upsertRecord(actor, params.object, recordInputSchema.parse(await readJson(req)), { source: actor.via });
  return result(record, { status: created ? 201 : 200, meta: { created } });
});
