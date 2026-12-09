import { searchParams, withApi } from "@/server/http/handler";
import { parseListParams } from "@/server/http/list-params";
import { exportCsv } from "@/server/modules/exports/service";

export const GET = withApi<{ object: string }>(async ({ actor, req, params }) => {
  const { filename, stream } = await exportCsv(actor, params.object, parseListParams(searchParams(req)));
  return new Response(stream, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${filename}"`,
      "cache-control": "no-store",
    },
  });
});
