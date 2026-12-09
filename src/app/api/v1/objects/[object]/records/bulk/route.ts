import { z } from "zod";
import { readJson, withApi } from "@/server/http/handler";
import { BULK_MAX, bulkWrite } from "@/server/modules/records/bulk";

const schema = z.object({
  records: z.array(z.object({ data: z.record(z.string(), z.unknown()), ownerId: z.uuid().nullable().optional() })).min(1).max(BULK_MAX),
  mode: z.enum(["upsert", "create"]).default("upsert"),
});

export const POST = withApi<{ object: string }>(async ({ actor, req, params }) => {
  const body = schema.parse(await readJson(req));
  return bulkWrite(actor, params.object, body.records, { mode: body.mode, source: actor.via, unknown: "reject" });
});
